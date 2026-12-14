// Swap routes over Uniswap v3 and v4 and the Pons bonding curves on Robinhood Chain. A route is a list of pools that
// leads from a token to ETH.
// Tokens may trade against ETH, USDG or another token (Pons launches often pair with a tokenized stock); the route
// then goes on from there. Every candidate route is quoted on-chain for the exact amount and the best one is used.
//
// v3-only routes go through SwapRouter02 (see chain.js). Anything that touches a v4 pool goes through Uniswap's
// Universal Router, which holds the tokens only inside the one transaction and sends everything out at the end,
// with the minimum the user accepted. All addresses are from Uniswap's official deployment list.
import { parseAbi, encodeAbiParameters, encodeFunctionData, encodePacked, keccak256, getAddress, formatUnits, parseUnits } from 'viem';
import { client, CHAIN, ADDR, bestV3Pool, ethUsd, tokenMeta, once, peek, forget, poolPrice, encodeV3, livePriceV3, checkAddress, httpError } from './chain.js';
import * as market from './market.js';
import * as pons from './pons.js';

export const ETH = '0x0000000000000000000000000000000000000000';
export const V4 = {
  positions: getAddress('0x58daec3116aae6d93017baaea7749052e8a04fa7'),
  quoter: getAddress('0x8dc178efb8111bb0973dd9d722ebeff267c98f94'),
  state: getAddress('0xf3334192d15450cdd385c8b70e03f9a6bd9e673b'),
  router: getAddress('0x8876789976decbfcbbbe364623c63652db8c0904'),
  permit2: getAddress('0x000000000022D473030F116dDEE9F6B43aC78BA3'),
};
const PONS_HOOK = getAddress('0xe5e702641ea86f4ae6cc3cdaed2b886f976be044'); // PonsV2MemeHook: fee 0, tick spacing 200
const KNOWN_HOOKS = new Set([ETH, PONS_HOOK]);
const MAX_ROUTES = 4;

const KEY = '(address currency0,address currency1,uint24 fee,int24 tickSpacing,address hooks)';
const KEY_T = { type: 'tuple', components: [{ name: 'currency0', type: 'address' }, { name: 'currency1', type: 'address' }, { name: 'fee', type: 'uint24' }, { name: 'tickSpacing', type: 'int24' }, { name: 'hooks', type: 'address' }] };
const ABI = parseAbi([
  'function poolKeys(bytes25) view returns (address,address,uint24,int24,address)',
  'function getLiquidity(bytes32) view returns (uint128)',
  'function getSlot0(bytes32) view returns (uint160 sqrtPriceX96,int24 tick,uint24 protocolFee,uint24 lpFee)',
  `function quoteExactInputSingle((${KEY} poolKey,bool zeroForOne,uint128 exactAmount,bytes hookData)) returns (uint256 amountOut,uint256 gasEstimate)`,
  'function quoteExactInput(bytes path,uint256 amountIn) returns (uint256 amountOut,uint160[] a,uint32[] b,uint256 gasEstimate)',
  'function execute(bytes commands,bytes[] inputs,uint256 deadline) payable',
]);
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
export const poolId = k => keccak256(encodeAbiParameters([KEY_T], [k]));

/** The v4 pool behind a pool id: its two currencies, fee, tick spacing and hook, as Uniswap's PositionManager recorded them. */
async function poolKey(id) {
  return once('v4key:' + id, 86400000, async () => {
    const [currency0, currency1, fee, tickSpacing, hooks] = await client.readContract({ address: V4.positions, abi: ABI, functionName: 'poolKeys', args: [id.slice(0, 52)] });
    const key = { currency0: getAddress(currency0), currency1: getAddress(currency1), fee, tickSpacing, hooks: getAddress(hooks) };
    return tickSpacing && poolId(key) === id ? key : null;
  });
}

/** Live v4 pools of a token, deepest first. */
async function v4Pools(token) {
  return once('v4pools:' + token, 300000, async () => {
    const found = new Map(await market.v4Pairs(token)); // pool id -> liquidity in USD
    // A fresh Pons graduate may not be listed anywhere yet, but its pool can be worked out from the token.
    if (!found.size) for (const q of [ETH, ADDR.USDG]) {
      const [currency0, currency1] = q.toLowerCase() < token.toLowerCase() ? [q, token] : [token, q];
      found.set(poolId({ currency0, currency1, fee: 0, tickSpacing: 200, hooks: PONS_HOOK }), 0);
    }
    const ids = [...found].sort((a, b) => b[1] - a[1]).slice(0, 8);
    const list = await Promise.all(ids.map(async ([id, usd]) => {
      const [key, liq] = await Promise.all([poolKey(id), client.readContract({ address: V4.state, abi: ABI, functionName: 'getLiquidity', args: [id] })]);
      if (!key || liq === 0n) return null;
      const side = [key.currency0, key.currency1].findIndex(c => same(c, token)); if (side < 0) return null;
      return { id, key, usd, other: side ? key.currency0 : key.currency1 };
    }));
    return list.filter(Boolean);
  });
}

const v3Hop = (from, to, p) => ({ v: 3, from, to, fee: p.fee, pool: p.pool });
/** Routes from `token` to ETH (the sell direction), deepest first: [{ usd, hops }]. */
async function routes(token, depth = 0) {
  const curve = await pons.activeCurve(token);
  const [v3, v4] = curve ? [null, []] : await Promise.all([bestV3Pool(token), v4Pools(token)]); // a token on its curve trades nowhere else
  const out = [];
  const on = async (hop, usd) => {
    if (same(hop.to, ETH) || same(hop.to, ADDR.WETH)) return out.push({ usd, hops: [hop] });
    if (same(hop.to, ADDR.USDG)) return out.push({ usd, hops: [hop, v3Hop(ADDR.USDG, ADDR.WETH, await bestV3Pool(ADDR.WETH))] });
    if (depth) return; // one token in between is enough
    const next = (await routes(hop.to, 1))[0];
    if (next && !next.hops.some(h => same(h.to, token) || h.v === 'pons')) out.push({ usd: Math.min(usd, next.usd || usd), hops: [hop, ...next.hops] });
  };
  if (v3) await on(v3Hop(token, v3.quote, v3), v3.quoteSideUsd * 2);
  if (curve) await on({ v: 'pons', from: token, to: curve.pair, token, pair: curve.pair, curve: curve.curve }, 1);
  for (const p of v4) await on({ v: 4, from: token, to: p.other, key: p.key, id: p.id }, p.usd);
  return out.sort((a, b) => b.usd - a.usd);
}
export async function routesFor(token) {
  const none = noRoute.get(token); if (none && Date.now() - none < 30000) return [];
  // Routes are kept for 5 minutes, but a token can leave its curve for Uniswap at any moment.
  const kept = peek('routes:' + token);
  if (kept?.[0]?.hops[0].v === 'pons' && !(await pons.activeCurve(token))) { forget('routes:' + token); forget('v4pools:' + token); }
  const all = await once('routes:' + token, 300000, async () => (await routes(token)).slice(0, MAX_ROUTES));
  // "no route" is only remembered briefly: a pool may have just opened, or a data source may have been down
  if (all.length) noRoute.delete(token); else { noRoute.set(token, Date.now()); forget('routes:' + token); forget('v4pools:' + token); forget('pool:' + token); }
  return all;
}
const noRoute = new Map();

/** How the desk describes a token's swap route, or null when there is none. */
export async function swapInfo(token) {
  const r = (await routesFor(token))[0];
  return r ? describe(r.hops) : null;
}
function describe(hops) {
  return { version: hops.some(h => h.v === 'pons') ? 'pons' : hops.some(h => h.v === 4) ? 'v4' : 'v3', pools: hops.length, customHook: hops.some(h => h.v === 4 && !KNOWN_HOOKS.has(h.key.hooks)) };
}

/** USD price of a token along its deepest route, read from the pools (no trade size, no fees). */
export async function routePrice(token) {
  const r = (await routesFor(token))[0]; if (!r) return null;
  let px = await ethUsd();
  for (const h of r.hops) px *= h.v === 'pons' ? await pons.price(h) : h.v === 3 ? await poolPrice(h.pool, h.from, h.to) : await v4Price(h);
  const h = r.hops[0];
  return px > 0 && isFinite(px) ? { priceUsd: px, pool: h.pool || h.curve || h.id, fee: h.fee ?? h.key?.fee ?? null, source: h.v === 'pons' ? 'pons-curve' : 'uniswap-v' + h.v } : null;
}
async function v4Price(h) {
  const [[sq], a, b] = await Promise.all([client.readContract({ address: V4.state, abi: ABI, functionName: 'getSlot0', args: [h.id] }), tokenMeta(h.from), tokenMeta(h.to)]);
  const raw = (Number(sq) / 2 ** 96) ** 2; // currency1 per currency0
  return (same(h.key.currency0, h.from) ? raw : 1 / raw) * 10 ** (a.decimals - b.decimals);
}

/** True when the contract itself said no, as opposed to the RPC being unreachable or busy. */
const reverted = e => /revert|Nothing comes out/i.test(String(e?.shortMessage || e?.message));
const v3Path = h => encodePacked(['address', 'uint24', 'address'], [h.from, h.fee, h.to]);
export async function quoteHops(hops, amountIn, info = {}) {
  let x = amountIn;
  for (const h of hops) {
    if (h.v === 'pons') { const q = await pons.quoteCurve(h, x); Object.assign(info, { partial: q.partial, snipeBps: q.snipeBps }); x = q.out; if (x === 0n) throw new Error('Nothing comes out'); continue; }
    const { result } = await client.simulateContract(h.v === 3
      ? { address: ADDR.quoter, abi: ABI, functionName: 'quoteExactInput', args: [v3Path(h), x] }
      : { address: V4.quoter, abi: ABI, functionName: 'quoteExactInputSingle', args: [{ poolKey: h.key, zeroForOne: same(h.from, h.key.currency0), exactAmount: x, hookData: '0x' }] });
    x = result[0]; if (x === 0n) throw new Error('Nothing comes out');
  }
  return x;
}

const DRY = '0x00000000000000000000000000000000000d0517'; // an unused address, given ETH only inside the dry run
/** Dry run: would spending `amountIn` ETH along `hops`, which lead back to ETH, return at least `minOut`? */
async function roundTrip(hops, amountIn, minOut) {
  const tx = encodeSwap({ hops, amountIn, minOut, deadline: BigInt(Math.floor(Date.now() / 1000) + 600) });
  try { await client.call({ account: DRY, to: tx.to, data: tx.data, value: tx.value, stateOverride: [{ address: DRY, balance: amountIn + 10n ** 18n }] }); return true; }
  catch (e) { if (!reverted(e)) throw e; return false; }
}

/** The route that gives the most for this exact amount: { hops, amountOut, ...describe } or null when no route works. */
export async function bestRoute(token, side, amountIn) {
  const list = (await routesFor(token)).map(r => (side === 'sell' ? r.hops : r.hops.slice().reverse().map(h => ({ ...h, from: h.to, to: h.from }))));
  if (!list.length) return null;
  const got = await Promise.all(list.map(hops => { const info = {}; return quoteHops(hops, amountIn, info).then(amountOut => ({ hops, amountOut, ...info }), e => ({ e })); }));
  const ranked = got.filter(g => g.hops).sort((a, b) => (b.amountOut > a.amountOut ? 1 : -1));
  // Routes that pay within 0.3% of the best count as equal. Then plain v3 goes first (fewer approvals), and pools
  // with unknown custom code go last.
  const top = ranked[0]?.amountOut, odd = g => (g.hops.every(h => h.v === 3) ? 0 : describe(g.hops).customHook ? 2 : 1);
  const near = ranked.filter(g => g.amountOut * 1000n >= top * 997n).sort((a, b) => odd(a) - odd(b));
  ranked.splice(0, near.length, ...near);
  let ok = ranked[0], trapped = false;
  // v4 pools can run custom code (hooks), and some let you buy but refuse every sale. So before a buy goes
  // through one, sell the result back in a dry run and skip the pools that will not take it.
  if (side === 'buy') for (ok of [...ranked, null]) {
    if (!ok || !ok.hops.some(h => h.v === 4) || ok.hops.some(h => h.v === 'pons')) break; // a curve always buys back
    const back = ok.hops.slice().reverse().map(h => ({ ...h, from: h.to, to: h.from }));
    try { ok.sellBack = await quoteHops(back, ok.amountOut); break; } catch (e) { if (!reverted(e)) throw e; }
    // A pool nobody has bought from yet holds no ETH, so that quote fails although the sale would work after the
    // buy. Ask again with the buy and the sale in one dry-run transaction before calling the pool a trap.
    if (await roundTrip([...ok.hops, ...back], amountIn, amountIn * 85n / 100n)) { ok.emptyPool = true; break; }
    if (await roundTrip([...ok.hops, ...back], amountIn, 1n)) { ok.emptyPool = ok.poorSellBack = true; break; }
    trapped = true;
  }
  if (!ok) {
    const own = got.find(g => g.e && (g.e.status || !reverted(g.e))); if (own) throw own.e;
    throw Object.assign(new Error(trapped ? 'Blocked for your safety: this token can be bought, but its pool refuses to buy it back.' : side === 'sell' ? 'The pool cannot take this sale right now, most often because it holds too little ETH. Try a smaller amount.' : 'The pool cannot fill this amount right now. Try a smaller one.'), { status: 422 });
  }
  return { ...ok, ...describe(ok.hops), path: await Promise.all([ok.hops[0].from, ...ok.hops.map(h => h.to)].map(a => tokenMeta(a).then(m => m.symbol === 'WETH' ? 'ETH' : m.symbol))) };
}

/* ---------- Universal Router 2.1.1 calldata (its v3 and v4 inputs carry an extra per-hop price limit, unused here) ---------- */
const ME = '0x0000000000000000000000000000000000000002', USER = '0x0000000000000000000000000000000000000001'; // the router itself, and whoever sent the transaction
const ALL = 1n << 255n; // "the router's whole balance"
const enc = (types, vals) => encodeAbiParameters(types.map(type => (typeof type === 'string' ? { type } : type)), vals);

/** One transaction that runs `hops` and pays the sender at least `minOut`. Tokens being sold are pulled in through Permit2. */
export function encodeSwap({ hops, amountIn, minOut, deadline }) {
  const cmds = [], inputs = [], add = (c, types, vals) => { cmds.push(c); inputs.push(enc(types, vals)); };
  const isEth = a => same(a, ETH), isWeth = a => same(a, ADDR.WETH), native = a => isEth(a) || isWeth(a);
  const buying = native(hops[0].from);
  let have = buying ? ETH : hops[0].from;
  if (!buying) add(0x02, ['address', 'address', 'uint160'], [have, ME, amountIn]); // PERMIT2_TRANSFER_FROM
  for (const h of hops) {
    if (isEth(have) && isWeth(h.from)) add(0x0b, ['address', 'uint256'], [ME, ALL]); // WRAP_ETH
    if (isWeth(have) && isEth(h.from)) add(0x0c, ['address', 'uint256'], [ME, 0n]); // UNWRAP_WETH
    if (h.v === 3) add(0x00, ['address', 'uint256', 'uint256', 'bytes', 'bool', 'uint256[]'], [ME, ALL, 0n, v3Path(h), false, []]); // V3_SWAP_EXACT_IN
    else add(0x10, ['bytes', 'bytes[]'], ['0x0b060e', [ // V4_SWAP: SETTLE, SWAP_EXACT_IN_SINGLE, TAKE
      enc(['address', 'uint256', 'bool'], [h.from, ALL, false]),
      enc([{ type: 'tuple', components: [{ name: 'poolKey', ...KEY_T }, { name: 'zeroForOne', type: 'bool' }, { name: 'amountIn', type: 'uint128' }, { name: 'amountOutMinimum', type: 'uint128' }, { name: 'minHopPriceX36', type: 'uint256' }, { name: 'hookData', type: 'bytes' }] }],
        [{ poolKey: h.key, zeroForOne: same(h.from, h.key.currency0), amountIn: 0n, amountOutMinimum: 0n, minHopPriceX36: 0n, hookData: '0x' }]),
      enc(['address', 'address', 'uint256'], [h.to, ME, 0n]),
    ]]);
    have = h.to;
  }
  if (isWeth(have) && !buying) add(0x0c, ['address', 'uint256'], [USER, minOut]); // UNWRAP_WETH to the sender
  else add(0x04, ['address', 'address', 'uint256'], [have, USER, minOut]); // SWEEP to the sender
  const commands = '0x' + cmds.map(c => c.toString(16).padStart(2, '0')).join('');
  return { to: V4.router, data: encodeFunctionData({ abi: ABI, functionName: 'execute', args: [commands, inputs, deadline] }), value: buying ? amountIn : 0n };
}

/* ---------- what the desk, the rules and the API use ---------- */
/** Live on-chain USD price of a token (null when it has no pool Lumyth can read). */
export async function livePrice(token) {
  token = checkAddress(token);
  if (same(token, ADDR.WETH) || same(token, ADDR.USDG)) return livePriceV3(token);
  return routePrice(token);
}

/** Quote: side 'buy' spends `amount` ETH for the token; side 'sell' spends `amount` tokens for ETH. */
export async function quote({ token, side, amount }) {
  token = checkAddress(token); side = side === 'sell' ? 'sell' : 'buy';
  const meta = await tokenMeta(token), inDec = side === 'buy' ? 18 : meta.decimals, outDec = side === 'buy' ? meta.decimals : 18;
  if (!/^\d*\.?\d+$/.test(String(amount).trim())) throw httpError(400, 'Amount must be a plain number');
  const amountIn = parseUnits(String(amount).trim(), inDec);
  if (amountIn <= 0n) throw httpError(400, 'Amount must be above zero');
  const best = await bestRoute(token, side, amountIn);
  if (!best) throw httpError(422, (await pons.launch(token).catch(() => null))?.phase === 1
    ? 'This token has just sold out its Pons curve and is moving to Uniswap. Try again in a few minutes.'
    : 'This token has no Pons curve and no Uniswap v3 or v4 pool that leads to ETH, so it cannot be swapped here right now.');
  return {
    token: meta, side, amountIn, amountOut: best.amountOut, hops: best.hops, amountInFmt: formatUnits(amountIn, inDec), amountOutFmt: formatUnits(best.amountOut, outDec),
    route: { version: best.version, path: best.path, customHook: best.customHook, sellBackEth: best.sellBack != null ? formatUnits(best.sellBack, 18) : null, emptyPool: !!best.emptyPool, poorSellBack: !!best.poorSellBack, partial: !!best.partial, snipeBps: best.snipeBps || 0 },
  };
}

const ERC20 = parseAbi(['function allowance(address,address) view returns (uint256)', 'function approve(address,uint256) returns (bool)']);
const PERMIT2 = parseAbi(['function allowance(address,address,address) view returns (uint160 amount,uint48 expiration,uint48 nonce)', 'function approve(address token,address spender,uint160 amount,uint48 expiration)']);

/**
 * Unsigned transactions for a swap: `approvals` (zero to two, each for exactly this amount) and then `tx`.
 * The user (or the bot wallet) signs them; the server never holds user keys.
 */
export async function buildSwap({ token, side, amount, slippageBps = 100, from, payWith = null }) {
  from = checkAddress(from);
  if (!(slippageBps >= 1 && slippageBps <= 3000)) throw httpError(400, 'Slippage must be between 0.01% and 30%');
  if (payWith) return buildCurveLeg({ token, amount, slippageBps, from, payWith, side: 'buy' });
  const q = await quote({ token, side, amount });
  if (q.hops.some(h => h.v === 'pons')) return buildPons(q, { amount, slippageBps, from });
  const now = Math.floor(Date.now() / 1000), deadline = BigInt(now + 600);
  const minOut = q.amountOut * BigInt(10000 - Math.round(slippageBps)) / 10000n;
  if (minOut <= 0n) throw httpError(422, 'This amount is too small to swap');
  const v4 = q.hops.some(h => h.v === 4), approvals = [];
  const tx = v4 ? encodeSwap({ hops: q.hops, amountIn: q.amountIn, minOut, deadline }) : encodeV3({ hops: q.hops, side: q.side, amountIn: q.amountIn, minOut, deadline, from });
  if (q.side === 'sell') {
    const spender = v4 ? V4.permit2 : ADDR.router, t = q.token.address;
    const [a, p] = await Promise.all([
      client.readContract({ address: t, abi: ERC20, functionName: 'allowance', args: [from, spender] }),
      v4 ? client.readContract({ address: V4.permit2, abi: PERMIT2, functionName: 'allowance', args: [from, t, V4.router] }) : null,
    ]);
    if (a < q.amountIn) approvals.push({ to: t, data: encodeFunctionData({ abi: ERC20, functionName: 'approve', args: [spender, q.amountIn] }), value: '0x0' });
    if (v4 && (p[0] < q.amountIn || Number(p[1]) < now + 120)) approvals.push({ to: V4.permit2, data: encodeFunctionData({ abi: PERMIT2, functionName: 'approve', args: [t, V4.router, q.amountIn, now + 1800] }), value: '0x0' });
  }
  let simulation = 'skipped (approval needed first)';
  if (!approvals.length) {
    try { await client.call({ account: from, to: tx.to, data: tx.data, value: tx.value }); simulation = 'ok'; }
    catch (e) { simulation = 'would fail: ' + (e.shortMessage || e.message).split('\n')[0]; }
  }
  const outDec = q.side === 'buy' ? q.token.decimals : 18;
  return {
    chainId: CHAIN.id, from, approvals, tx: { to: tx.to, data: tx.data, value: '0x' + tx.value.toString(16) }, simulation,
    quote: { side: q.side, amountIn: q.amountInFmt, amountOut: q.amountOutFmt, minOut: formatUnits(minOut, outDec), slippageBps, symbol: q.token.symbol, route: q.route },
  };
}

/* ---------- Pons curves ---------- */
/**
 * A curve that trades against ETH is one transaction. One that trades against another token (a tokenized stock) takes
 * two swaps: ETH to that token on Uniswap, then that token on the curve, or the other way round to sell. The answer is
 * then the first swap plus `next`, the swap to ask for once the first is confirmed, with whatever `next.spend` came in.
 */
async function buildPons(q, { amount, slippageBps, from }) {
  const hop = q.hops.find(h => h.v === 'pons');
  if (same(hop.pair, ETH)) return buildCurveLeg({ token: hop.token, side: q.side, amount, slippageBps, from });
  const pair = await tokenMeta(hop.pair), spend = { spend: hop.pair, decimals: pair.decimals, symbol: pair.symbol };
  if (q.side === 'buy') return { ...await buildSwap({ token: hop.pair, side: 'buy', amount, slippageBps, from }), next: { ...spend, token: hop.token, side: 'buy', payWith: hop.pair } };
  return { ...await buildCurveLeg({ token: hop.token, side: 'sell', amount, slippageBps, from }), next: { ...spend, token: hop.pair, side: 'sell' } };
}

/** One trade on the token's curve, paid in (or paid out in) the token it is paired with. */
async function buildCurveLeg({ token, side, amount, slippageBps, from, payWith }) {
  token = checkAddress(token);
  const l = await pons.activeCurve(token);
  if (!l || (payWith && !same(payWith, l.pair))) throw httpError(422, 'This token is no longer on its Pons curve. Nothing was swapped; please ask for a new quote.');
  const [t, p] = await Promise.all([tokenMeta(token), tokenMeta(l.pair)]), buying = side === 'buy', [inn, out] = buying ? [p, t] : [t, p];
  if (!/^\d*\.?\d+$/.test(String(amount).trim())) throw httpError(400, 'Amount must be a plain number');
  const amountIn = parseUnits(String(amount).trim(), inn.decimals); if (amountIn <= 0n) throw httpError(400, 'Amount must be above zero');
  const hop = { v: 'pons', token, pair: l.pair, curve: l.curve, from: buying ? l.pair : token, to: buying ? token : l.pair };
  const r = await pons.quoteCurve(hop, amountIn), minOut = r.out * BigInt(10000 - Math.round(slippageBps)) / 10000n;
  if (minOut <= 0n) throw httpError(422, 'This amount is too small to swap');
  const tx = pons.encodeCurve(hop, amountIn, minOut, from), approvals = [];
  if (!same(hop.from, ETH)) {
    const a = await client.readContract({ address: hop.from, abi: ERC20, functionName: 'allowance', args: [from, l.curve] });
    if (a < amountIn) approvals.push({ to: hop.from, data: encodeFunctionData({ abi: ERC20, functionName: 'approve', args: [l.curve, amountIn] }), value: '0x0', spender: 'the Pons curve', symbol: inn.symbol });
  }
  let simulation = 'skipped (approval needed first)';
  if (!approvals.length) {
    try { await client.call({ account: from, to: tx.to, data: tx.data, value: tx.value }); simulation = 'ok'; }
    catch (e) { simulation = 'would fail: ' + (e.shortMessage || e.message).split('\n')[0]; }
  }
  return {
    chainId: CHAIN.id, from, approvals, tx: { to: tx.to, data: tx.data, value: '0x' + tx.value.toString(16) }, simulation,
    quote: { side, amountIn: formatUnits(amountIn, inn.decimals), amountOut: formatUnits(r.out, out.decimals), minOut: formatUnits(minOut, out.decimals), slippageBps, symbol: t.symbol, route: { version: 'pons', path: [inn.symbol, out.symbol], partial: r.partial, snipeBps: r.snipeBps } },
  };
}
