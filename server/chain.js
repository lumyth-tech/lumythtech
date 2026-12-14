// Robinhood Chain (chain id 4663) on-chain access: token metadata, Uniswap v3 pools, prices and v3 calldata.
// Routing across v3 and v4, quotes and finished swap transactions are in route.js. Addresses are Uniswap's official Robinhood Chain deployment, checked on-chain
// (router.factory() and quoter.factory() both return the factory below, WETH9() returns WETH).
import { createPublicClient, createWalletClient, http, parseAbi, defineChain, encodeFunctionData, encodePacked, formatUnits, getAddress, isAddress } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { ENV } from './env.js';

export const CHAIN = defineChain({
  id: 4663, name: 'Robinhood Chain', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: [ENV.RPC_URL] } },
  blockExplorers: { default: { name: 'Blockscout', url: 'https://robinhoodchain.blockscout.com' } },
  contracts: { multicall3: { address: '0xcA11bde05977b3631167028862bE2a173976CA11' } },
});
export const ADDR = {
  factory: getAddress('0x1f7d7550b1b028f7571e69a784071f0205fd2efa'),
  quoter: getAddress('0x33e885ed0ec9bf04ecfb19341582aadcb4c8a9e7'),
  router: getAddress('0xcaf681a66d020601342297493863e78c959e5cb2'),
  WETH: getAddress('0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73'),
  USDG: getAddress('0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168'),
};
const ADDRESS_THIS = '0x0000000000000000000000000000000000000002'; // SwapRouter02: keep output in the router
const FEES = [100, 500, 3000, 10000];
const ZERO = '0x0000000000000000000000000000000000000000';

export const client = createPublicClient({ chain: CHAIN, batch: { multicall: { wait: 8 } }, /* reads made together go out as one call */ transport: http(ENV.RPC_URL, { timeout: 20000, retryCount: 2 }) });

const ERC20 = parseAbi(['function symbol() view returns (string)', 'function name() view returns (string)', 'function decimals() view returns (uint8)', 'function totalSupply() view returns (uint256)', 'function balanceOf(address) view returns (uint256)', 'function allowance(address,address) view returns (uint256)', 'function approve(address,uint256) returns (bool)']);
const FACTORY = parseAbi(['function getPool(address,address,uint24) view returns (address)']);
const POOL = parseAbi(['function slot0() view returns (uint160 sqrtPriceX96,int24 tick,uint16,uint16,uint16,uint8,bool)', 'function token0() view returns (address)', 'function liquidity() view returns (uint128)']);
const ROUTER = parseAbi([
  'function exactInput((bytes path,address recipient,uint256 amountIn,uint256 amountOutMinimum)) payable returns (uint256 amountOut)',
  'function unwrapWETH9(uint256 amountMinimum,address recipient) payable',
  'function multicall(uint256 deadline,bytes[] data) payable returns (bytes[])',
]);

const memo = new Map();
export async function once(key, ttl, fn) { const h = memo.get(key); if (h && Date.now() - h.t < ttl) return h.v; const v = await fn(); memo.set(key, { t: Date.now(), v }); return v; }
export const peek = key => memo.get(key)?.v;
export const forget = key => memo.delete(key);

export function checkAddress(a) { if (!isAddress(a || '')) throw httpError(400, 'Not a valid address: ' + a); return getAddress(a); }
export function httpError(status, message) { const e = new Error(message); e.status = status; return e; }

export async function tokenMeta(token) {
  token = checkAddress(token);
  if (token === ZERO) return { address: ZERO, symbol: 'ETH', name: 'Ether', decimals: 18 };
  return once('meta:' + token, 86400000, async () => {
    const [symbol, name, decimals, totalSupply] = await Promise.all(['symbol', 'name', 'decimals', 'totalSupply'].map(f => client.readContract({ address: token, abi: ERC20, functionName: f })));
    return { address: token, symbol, name, decimals: Number(decimals), totalSupply: formatUnits(totalSupply, Number(decimals)) };
  });
}

/**
 * The v3 pool with the deepest quote side (WETH or USDG, valued in USD) for `token`, among pools with active
 * liquidity. A pool full of the token but empty on the quote side is dead, so the quote side is what counts.
 */
export async function bestV3Pool(token) {
  token = checkAddress(token);
  return once('pool:' + token, 600000, async () => {
    const found = [];
    // WETH/USDG itself is priced in USDG only, so only the USDG side counts there.
    const quotes = token === ADDR.WETH ? [ADDR.USDG] : token === ADDR.USDG ? [ADDR.WETH] : [ADDR.WETH, ADDR.USDG];
    const ethPx = token === ADDR.WETH || token === ADDR.USDG ? 0 : await ethUsd();
    await Promise.all(quotes.flatMap(quote => FEES.map(async fee => {
      const pool = await client.readContract({ address: ADDR.factory, abi: FACTORY, functionName: 'getPool', args: [token, quote, fee] });
      if (pool === ZERO) return;
      const [liq, qbal] = await Promise.all([
        client.readContract({ address: pool, abi: POOL, functionName: 'liquidity' }),
        client.readContract({ address: quote, abi: ERC20, functionName: 'balanceOf', args: [pool] }),
      ]);
      if (liq === 0n || qbal === 0n) return;
      const usd = quote === ADDR.USDG ? Number(formatUnits(qbal, 6)) : Number(formatUnits(qbal, 18)) * (ethPx || 1);
      found.push({ pool, quote, fee, usd });
    })));
    found.sort((a, b) => b.usd - a.usd);
    return found[0] ? { pool: found[0].pool, quote: found[0].quote, fee: found[0].fee, quoteSideUsd: Math.round(found[0].usd) } : null;
  });
}

/** Units of `quote` per one `base` in a v3 pool, from slot0 (raw price = token1 per token0 in base units). */
export async function poolPrice(pool, base, quote) {
  const [s, t0] = await Promise.all([
    client.readContract({ address: pool, abi: POOL, functionName: 'slot0' }),
    once('t0:' + pool, 86400000, () => client.readContract({ address: pool, abi: POOL, functionName: 'token0' })),
  ]);
  const [mb, mq] = await Promise.all([tokenMeta(base), tokenMeta(quote)]);
  const sq = Number(s[0]) / 2 ** 96, raw = sq * sq;
  return getAddress(t0) === getAddress(base) ? raw * 10 ** (mb.decimals - mq.decimals) : 1 / (raw * 10 ** (mq.decimals - mb.decimals));
}

/** ETH price in USD from the WETH/USDG pool, on-chain. */
export async function ethUsd() {
  return once('ethusd', 5000, async () => {
    const best = await bestV3Pool(ADDR.WETH);
    return poolPrice(best.pool, ADDR.WETH, ADDR.USDG);
  });
}

/** Live USD price of a token from its v3 pool (null when the token has no v3 pool against WETH/USDG). */
export async function livePriceV3(token) {
  token = checkAddress(token);
  if (token === ADDR.WETH) return { priceUsd: await ethUsd(), source: 'uniswap-v3' };
  if (token === ADDR.USDG) return { priceUsd: 1, source: 'peg' };
  const best = await bestV3Pool(token); if (!best) return null;
  const inQuote = await poolPrice(best.pool, token, best.quote);
  const usd = best.quote === ADDR.USDG ? inQuote : inQuote * (await ethUsd());
  return { priceUsd: usd, priceQuote: inQuote, quote: best.quote === ADDR.WETH ? 'WETH' : 'USDG', pool: best.pool, fee: best.fee, source: 'uniswap-v3' };
}

function encodePath(hops) {
  const types = [], vals = [];
  hops.forEach(([a, fee, b], i) => { if (i === 0) { types.push('address'); vals.push(a); } types.push('uint24', 'address'); vals.push(fee, b); });
  return encodePacked(types, vals);
}

/** Calldata for a swap through v3 pools only (SwapRouter02). `hops` are [{ from, fee, to }] starting or ending at WETH. */
export function encodeV3({ hops, side, amountIn, minOut, deadline, from }) {
  const path = encodePath(hops.map(h => [h.from, h.fee, h.to]));
  const calls = side === 'buy'
    ? [encodeFunctionData({ abi: ROUTER, functionName: 'exactInput', args: [{ path, recipient: from, amountIn, amountOutMinimum: minOut }] })]
    : [
      encodeFunctionData({ abi: ROUTER, functionName: 'exactInput', args: [{ path, recipient: ADDRESS_THIS, amountIn, amountOutMinimum: minOut }] }),
      encodeFunctionData({ abi: ROUTER, functionName: 'unwrapWETH9', args: [minOut, from] }),
    ];
  return { to: ADDR.router, data: encodeFunctionData({ abi: ROUTER, functionName: 'multicall', args: [deadline, calls] }), value: side === 'buy' ? amountIn : 0n };
}

export async function balances(owner, token) {
  owner = checkAddress(owner);
  const eth = await client.getBalance({ address: owner });
  const out = { eth: formatUnits(eth, 18) };
  if (token && isAddress(token)) { const m = await tokenMeta(token); out.token = formatUnits(await client.readContract({ address: m.address, abi: ERC20, functionName: 'balanceOf', args: [owner] }), m.decimals); }
  return out;
}

/* ---------- optional bot wallet (only for AUTO_EXECUTE) ---------- */
let bot = null;
export function botAccount() {
  if (!ENV.BOT_PRIVATE_KEY) return null;
  if (!bot) { const account = privateKeyToAccount(ENV.BOT_PRIVATE_KEY.startsWith('0x') ? ENV.BOT_PRIVATE_KEY : '0x' + ENV.BOT_PRIVATE_KEY); bot = { account, wallet: createWalletClient({ account, chain: CHAIN, transport: http(ENV.RPC_URL) }) }; }
  return bot;
}
export async function botSend(built) {
  if (built.next) throw new Error('This token needs two swaps in a row, which automations do not do');
  const b = botAccount(); if (!b) throw new Error('No bot wallet configured');
  const hashes = [];
  for (const a of built.approvals) { const h = await b.wallet.sendTransaction({ to: a.to, data: a.data }); const rc = await client.waitForTransactionReceipt({ hash: h }); hashes.push(h); if (rc.status !== 'success') throw new Error('Approval reverted: ' + h); }
  const h = await b.wallet.sendTransaction({ to: built.tx.to, data: built.tx.data, value: BigInt(built.tx.value) });
  const rc = await client.waitForTransactionReceipt({ hash: h }); hashes.push(h);
  if (rc.status !== 'success') throw new Error('Swap reverted: ' + h);
  return hashes;
}
