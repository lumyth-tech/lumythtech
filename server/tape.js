// On-chain trade tape for Robinhood Chain. Every few seconds the server reads all Uniswap v3 and v4 Swap events, and
// the buys and sells on Pons bonding curves,
// of the newest blocks (one eth_getLogs call covers the whole chain; the free RPC allows 100 blocks per call) and
// keeps the last hours per pool in memory. Pons launches trade in these pools, so their buys and sells show up
// seconds after they happen, without GeckoTerminal and its rate limit. GeckoTerminal only fills in the history
// from before the server started.
import fs from 'node:fs';
import path from 'node:path';
import { parseAbiItem } from 'viem';
import { ROOT } from './env.js';
import { client, ethUsd, tokenMeta } from './chain.js';

const POOL_MANAGER = '0x8366a39cc670b4001a1121b8f6a443a643e40951'; // Uniswap v4 PoolManager on Robinhood Chain

const V3 = parseAbiItem('event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick)');
const V4 = parseAbiItem('event Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)');
const BUY = parseAbiItem('event CurveBuy(address indexed buyer, address indexed recipient, uint256 quoteIn, uint256 tokensOut, uint256 fee, uint256 tax)');
const SELL = parseAbiItem('event CurveSell(address indexed seller, address indexed recipient, uint256 tokensIn, uint256 quoteOut, uint256 fee, uint256 tax)');
const SPAN = 99n; // blocks per call (the RPC's limit is 100)
const KEEP_MS = 3 * 3600e3, PER_POOL = 400, TICK_MS = 4000, MAX_CHUNKS = 15;

const pools = new Map(); // pool address or v4 pool id (lowercase) -> [{ t, b, li, tx, a0, a1, sp, v4, eth }]
const fromOf = new Map(); // tx hash -> sender wallet
let next = 0n, since = 0, running = false;

async function tick() {
  if (running) return; running = true;
  try {
    const head = await client.getBlockNumber({ cacheTime: 0 });
    if (!next || head - next > SPAN * BigInt(MAX_CHUNKS)) next = head - SPAN; // first run, or too far behind: jump to now
    const eth = await ethUsd().catch(() => null);
    for (let i = 0; i < MAX_CHUNKS && next <= head; i++) {
      const to = next + SPAN > head ? head : next + SPAN;
      const [logs, blk] = await Promise.all([client.getLogs({ events: [V3, V4, BUY, SELL], fromBlock: next, toBlock: to }), client.getBlock({ blockNumber: to })]);
      const tTo = Number(blk.timestamp) * 1000;
      for (const l of logs) {
        const v4 = !!l.args.id, key = (v4 ? l.args.id : l.address).toLowerCase();
        if (v4 && l.address.toLowerCase() !== POOL_MANAGER) continue;
        let arr = pools.get(key); if (!arr) pools.set(key, (arr = []));
        // Blocks come about every 0.11 s, so the block's time is close enough from the chunk's last block.
        const at = { t: tTo - Number(to - l.blockNumber) * 108, b: l.blockNumber, li: l.logIndex, tx: l.transactionHash, eth };
        if (l.eventName === 'CurveBuy') arr.push({ ...at, side: 'buy', quote: l.args.quoteIn, tok: l.args.tokensOut });
        else if (l.eventName === 'CurveSell') arr.push({ ...at, side: 'sell', quote: l.args.quoteOut, tok: l.args.tokensIn });
        else arr.push({ ...at, a0: l.args.amount0, a1: l.args.amount1, sp: l.args.sqrtPriceX96, v4 });
        if (arr.length > PER_POOL) arr.splice(0, arr.length - PER_POOL);
      }
      if (!since) since = tTo - 11000;
      next = to + 1n;
    }
    prune();
  } catch { /* RPC hiccup: the next tick picks up from the same block */ } finally { running = false; }
}

let lastPrune = 0;
function prune() {
  const now = Date.now(); if (now - lastPrune < 60000) return; lastPrune = now;
  for (const [k, arr] of pools) {
    const keep = arr.filter(x => now - x.t < KEEP_MS);
    if (keep.length) pools.set(k, keep); else pools.delete(k);
  }
  if (fromOf.size > 50000) fromOf.clear();
}

// A restart hands its trades to the next process through a file, which that process deletes once it has read it. After
// a longer break there would be a hole in the tape, so it then starts empty.
const FILE = path.join(ROOT, 'data', 'tape.json');
function save() {
  try { fs.writeFileSync(FILE, JSON.stringify({ at: Date.now(), next, since, pools: [...pools], fromOf: [...fromOf] }, (k, v) => (typeof v === 'bigint' ? 'n:' + v : v))); } catch { /* the tape refills on its own */ }
}
function load() {
  try {
    const d = JSON.parse(fs.readFileSync(FILE, 'utf8'), (k, v) => (typeof v === 'string' && v.startsWith('n:') ? BigInt(v.slice(2)) : v));
    if (Date.now() - d.at < 90000) { next = d.next || 0n; since = d.since; for (const [k, v] of d.pools) pools.set(k, v); for (const [k, v] of d.fromOf) fromOf.set(k, v); }
  } catch { /* first start */ }
  fs.rm(FILE, { force: true }, () => {});
}

export function start() {
  load(); setInterval(tick, TICK_MS).unref?.(); tick();
  for (const sig of ['SIGTERM', 'SIGINT']) process.once(sig, () => { save(); process.exit(0); });
}

/** When the tape started: trades before this come from GeckoTerminal. */
export const coversSince = () => since;

const Q96 = 2 ** 96;
/**
 * The pool's swaps as trades of `token`, newest last, in the GeckoTerminal shape. Which side of the pool is the
 * token and what it trades against (ETH or USDG) is read off the pool price: the combination whose price matches
 * `refUsd` (the token's known USD price) wins. null when nothing matches, so the caller can fall back.
 */
export async function trades(pool, token, refUsd) {
  const arr = pools.get(String(pool).toLowerCase());
  if (!arr || !arr.length) return [];
  const meta = await tokenMeta(token).catch(() => null);
  const dec = meta?.decimals ?? 18, ref = Number(refUsd);
  if (!(ref > 0)) return null;
  const last = arr[arr.length - 1], eth = last.eth || (await ethUsd().catch(() => null));
  const p = (Number(last.sp) / Q96) ** 2; // currency1 per currency0, raw units
  let best = null;
  for (const tokenIs0 of [true, false]) for (const [qDec, qUsd] of [[18, eth], [6, 1]]) {
    if (!qUsd) continue;
    const inQuote = (tokenIs0 ? p : 1 / p) * 10 ** (dec - qDec), err = Math.abs(Math.log(inQuote * qUsd / ref));
    if (!best || err < best.err) best = { tokenIs0, qDec, isEth: qDec === 18, err };
  }
  if (!best || best.err > Math.log(3)) return null; // no reading lines up with the known price
  await fillFrom(arr.slice(-80));
  return arr.map(x => {
    const tok = Number(best.tokenIs0 ? x.a0 : x.a1) / 10 ** dec, q = Number(best.tokenIs0 ? x.a1 : x.a0) / 10 ** best.qDec;
    // v3 amounts are the pool's balance change; v4 amounts are the swapper's, so the signs are opposite.
    const buy = x.v4 ? tok > 0 : tok < 0;
    const usd = Math.abs(q) * (best.isEth ? (x.eth || eth) : 1);
    return { t: x.t, tx: x.tx, from: fromOf.get(x.tx) || null, side: buy ? 'buy' : 'sell', usd, priceUsd: tok ? usd / Math.abs(tok) : null, onchain: true };
  }).filter(x => x.usd > 0);
}

/** Trades on a token's Pons curve, newest last, in the same shape. `pair` is { decimals, usd } of the token it trades against. */
export async function curveTrades(curve, token, pair) {
  const arr = (pools.get(curve.toLowerCase()) || []).filter(x => x.side); if (!arr.length) return [];
  const dec = (await tokenMeta(token)).decimals;
  await fillFrom(arr.slice(-80));
  return arr.map(x => {
    const usd = Number(x.quote) / 10 ** pair.decimals * (pair.eth ? x.eth || pair.usd : pair.usd), tok = Number(x.tok) / 10 ** dec;
    return { t: x.t, tx: x.tx, from: fromOf.get(x.tx) || null, side: x.side, usd, priceUsd: tok ? usd / tok : null, onchain: true };
  }).filter(x => x.usd > 0);
}

// The wallet behind a swap is the transaction's sender; Swap events only name the router.
async function fillFrom(list) {
  const need = [...new Set(list.map(x => x.tx).filter(h => !fromOf.has(h)))].slice(-40);
  for (let i = 0; i < need.length; i += 10) {
    await Promise.all(need.slice(i, i + 10).map(h => client.getTransaction({ hash: h }).then(t => fromOf.set(h, t.from.toLowerCase())).catch(() => {})));
  }
}
export const stats = () => ({ pools: pools.size, swaps: [...pools.values()].reduce((a, x) => a + x.length, 0), next: String(next), top: [...pools].sort((a, b) => b[1].length - a[1].length).slice(0, 6).map(([k, v]) => k + " " + v.length) });
