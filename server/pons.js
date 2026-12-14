// Pons bonding curves on Robinhood Chain. A new Pons token is first sold by its own curve contract, which also buys it
// back; once the sale allocation is gone the token moves to a Uniswap v4 pool and route.js takes over from there.
// The curve is always looked up in Pons's launch factory, never taken from a data provider, so a lookalike contract
// is never used. The maths below is the curve's own (source verified on Sourcify: PonsV2BondingCurve.sol).
import { parseAbi, encodeFunctionData, getAddress } from 'viem';
import { client, tokenMeta, once, httpError } from './chain.js';

const FACTORY = getAddress('0x7ed598bcef8bd9edd8c97a195c6d13f40801ec7e'); // PonsV2LaunchFactory
const FACTORY_ABI = parseAbi(['function getLaunchedToken(address) view returns ((address token,address curve,address deployer,address creatorFeeRecipient,address pairToken,uint256 graduationThreshold,uint24 poolFee,int24 tickSpacing,uint16 creatorTaxBps,bool buybackEnabled,uint8 phase,uint256 sweptQuote,uint256 sweptTokens,uint256 sweptAt,bool exists))']);
const ABI = parseAbi([
  'function getReserves() view returns (uint256 quoteReserve,uint256 tokenReserve)',
  'function sellableTokens() view returns (uint256)',
  'function realQuoteReserve() view returns (uint256)',
  'function feeBps() view returns (uint256)',
  'function creatorTaxBps() view returns (uint256)',
  'function currentSnipeTaxBps(address) view returns (uint256)',
  'function buy(uint256 quoteIn,uint256 minTokensOut,address recipient) payable returns (uint256)',
  'function sell(uint256 tokensIn,uint256 minQuoteOut,address recipient) returns (uint256)',
]);
const NOBODY = '0x0000000000000000000000000000000000000001', BPS = 10000n;
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

/** The token's Pons launch: { curve, pair, phase } (phase 0 = on its curve, 1 = moving, 2 = on Uniswap), or null. `pair` 0x0 is ETH. */
export async function launch(token) {
  token = getAddress(token);
  const read = async () => {
    const l = await client.readContract({ address: FACTORY, abi: FACTORY_ABI, functionName: 'getLaunchedToken', args: [token] }).catch(e => { if (/revert/i.test(e.shortMessage || e.message)) return null; throw e; });
    return l?.exists ? { curve: getAddress(l.curve), pair: getAddress(l.pairToken), phase: l.phase } : null;
  };
  // Being on Uniswap, or not being a Pons token, does not change. A token on its curve can move any minute.
  const slow = await once('pons:' + token, 3600000, read);
  return slow && slow.phase < 2 ? once('ponsnow:' + token, 10000, read) : slow;
}
/** The same, but only while the token trades on its curve. */
export async function activeCurve(token) { const l = await launch(token); return l && l.phase === 0 ? l : null; }

const state = curve => once('ponsstate:' + curve, 1500, async () => {
  const read = (functionName, args) => client.readContract({ address: curve, abi: ABI, functionName, args });
  const [[quote, tokens], sellable, real, fee, tax, snipe] = await Promise.all([read('getReserves'), read('sellableTokens'), read('realQuoteReserve'), read('feeBps'), read('creatorTaxBps'), read('currentSnipeTaxBps', [NOBODY])]);
  return { quote, tokens, sellable, real, fee, tax, snipe };
});

/** What the curve holds of the pair token (the real money in it, in that token's smallest unit). */
export const held = async curve => (await state(curve)).real;

/** Units of the pair token per one token. */
export async function price(hop) {
  const [s, t, q] = await Promise.all([state(hop.curve), tokenMeta(hop.token), tokenMeta(hop.pair)]);
  return Number(s.quote) / Number(s.tokens) * 10 ** (t.decimals - q.decimals);
}

/** Exact output of a trade on the curve: { out, partial (the order takes the last tokens; the rest is refunded), snipeBps }. */
export async function quoteCurve(hop, amountIn) {
  const s = await state(hop.curve), closed = () => httpError(422, 'This token has just sold out its Pons curve and is moving to Uniswap. Try again in a few minutes.');
  if (s.sellable === 0n) throw closed();
  if (same(hop.from, hop.token)) {
    const gross = amountIn * s.quote / (s.tokens + amountIn);
    return { out: gross - gross * s.fee / BPS - gross * s.tax / BPS, partial: false, snipeBps: 0 };
  }
  const cap = BPS - s.fee - s.tax - 100n, snipe = s.snipe > cap ? cap : s.snipe;
  const net = amountIn - amountIn * s.fee / BPS - amountIn * s.tax / BPS - amountIn * snipe / BPS;
  const out = net * s.tokens / (s.quote + net);
  return out > s.sellable ? { out: s.sellable, partial: true, snipeBps: Number(snipe) } : { out, partial: false, snipeBps: Number(snipe) };
}

/** Calldata for a trade on the curve. It pays `to` directly and reverts below `minOut`. */
export function encodeCurve(hop, amountIn, minOut, to) {
  const buying = !same(hop.from, hop.token), native = BigInt(hop.pair) === 0n;
  return { to: hop.curve, data: encodeFunctionData({ abi: ABI, functionName: buying ? 'buy' : 'sell', args: [amountIn, minOut, to] }), value: buying && native ? amountIn : 0n };
}
