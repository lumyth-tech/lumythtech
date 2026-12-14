// Public data for the landing-page desk: the most traded token on Robinhood Chain right now.
// One upstream refresh every 2 minutes at most, however many visitors load the page.
import * as market from './market.js';
import { ADDR, ethUsd } from './chain.js';
import { quote } from './route.js';

const TTL = 120e3, STALE = 600e3;
const SKIP = new Set([ADDR.WETH, ADDR.USDG].map(a => a.toLowerCase()));
const STABLE = /^(usd\w*|dai|weth|eth|w?btc|cbbtc)$/i;
let cache = null, inflight = null;

function buckets(trades, n, from, to, fn) {
  const out = Array.from({ length: n }, () => fn.init());
  const span = Math.max(1, to - from);
  for (const t of trades) {
    if (t.t < from || t.t > to) continue;
    fn.add(out[Math.min(n - 1, Math.floor(((t.t - from) / span) * n))], t);
  }
  return out;
}

async function build() {
  // Most-traded real token: skip ETH, stablecoins and BTC wrappers, and pools with thin liquidity or a quiet last hour
  // (top-volume lists on this chain are full of zero-liquidity wash trading).
  const pools = await market.activePools();
  const traders = p => (p.txns?.buyers || 0) + (p.txns?.sellers || 0);
  const pick = pools
    .filter(p => !SKIP.has(p.base.toLowerCase()) && !STABLE.test((p.name || '').split(' / ')[0]) && p.liquidityUsd >= 50000 && p.volume?.h1 >= 5000)
    .sort((a, b) => traders(b) - traders(a))[0];
  if (!pick) throw new Error('No pools');
  const token = pick.base, symbol = (pick.name || '').split(' / ')[0];
  const [cs, info, trades, eth, q] = await Promise.all([
    market.candles(pick.pool, token, { timeframe: 'minute', aggregate: 5, limit: 48, anySource: true }),
    market.tokenInfo(token).catch(() => null),
    market.trades(pick.pool, token).catch(() => []),
    ethUsd().catch(() => null),
    quote({ token, side: 'buy', amount: '0.01' }).catch(() => null), // a real quote; nothing is built or sent
  ]);
  const candles = cs.slice(-48).map(k => ({ t: k.t, o: k.o, h: k.h, l: k.l, c: k.c, v: k.v }));
  const last = candles.at(-1);
  const price = info?.priceUsd ?? pick.priceUsd ?? last?.c ?? null;
  const mcap = info?.mcapUsd ?? pick.mcapUsd ?? info?.fdvUsd ?? pick.fdvUsd ?? null;
  const ratio = mcap && price ? mcap / price : null;

  // Trade flow over the window the tape covers, in USD.
  const now = Date.now(), recent = trades.filter(t => now - t.t < 6 * 3600e3);
  const from = recent.length ? recent[0].t : now - 3600e3;
  const flow = buckets(recent, 48, from, now, { init: () => [0, 0], add: (b, t) => { b[t.side === 'sell' ? 1 : 0] += t.usd || 0; } });
  const sizes = recent.map(t => t.usd || 0).sort((a, b) => a - b);
  const bigCut = Math.max(250, sizes[Math.floor(sizes.length * 0.9)] || 0);
  const big = buckets(recent, 16, from, now, { init: () => [0], add: (b, t) => { if ((t.usd || 0) >= bigCut) b[0]++; } }).map(b => b[0]);
  const buys = recent.filter(t => t.side !== 'sell').reduce((s, t) => s + (t.usd || 0), 0);
  const sells = recent.filter(t => t.side === 'sell').reduce((s, t) => s + (t.usd || 0), 0);

  // A few other active tokens, for the search list.
  const seen = new Set([token.toLowerCase()]), others = [];
  for (const p of pools) {
    const s = (p.name || '').split(' / ')[0], a = p.base.toLowerCase();
    if (seen.has(a) || SKIP.has(a) || STABLE.test(s) || !(p.liquidityUsd >= 20000)) continue;
    seen.add(a); others.push({ symbol: s, priceUsd: p.priceUsd, change24: p.change?.h24 ?? null });
    if (others.length === 4) break;
  }

  const d = info?.holders?.distribution;
  const dist = d ? { top10: Number(d.top_10) || 0, mid: (Number(d['11_30']) || 0) + (Number(d['31_50']) || 0), rest: Number(d.rest) || 0 } : null;

  return {
    updatedAt: now, ethUsd: eth, symbol, name: info?.name || symbol, address: token, pool: pick.pool, dex: pick.dex,
    priceUsd: price, change: pick.change, mcapUsd: mcap, liquidityUsd: pick.liquidityUsd, volume24: pick.volume?.h24 ?? null,
    holders: info?.holders?.count ?? null, dist,
    candles, mcapSeries: ratio ? candles.map(k => k.c * ratio) : candles.map(k => k.c), volSeries: candles.map(k => k.v || 0),
    flow, flowWindowMin: Math.round((now - from) / 60e3), netBuyUsd: buys - sells,
    others, recent: recent.slice(-6).reverse().map(t => ({ t: t.t, side: t.side, usd: t.usd, from: String(t.from || '').slice(0, 6) + '…' + String(t.from || '').slice(-4) })),
    quote: q ? { in: '0.01', out: q.amountOutFmt, min: String(Number(q.amountOutFmt) * 0.99), path: q.route.path, version: q.route.version } : null,
    bigTrades: { cutUsd: Math.round(bigCut), buckets: big, total: big.reduce((a, b) => a + b, 0) },
  };
}

/** Cached showcase. A copy up to 10 minutes old is sent at once while a fresh one loads; after a failed refresh the last good copy is used. */
export async function showcase() {
  if (cache && Date.now() - cache.updatedAt < TTL) return cache;
  inflight ||= build().then(v => (cache = v)).finally(() => { inflight = null; });
  if (cache && Date.now() - cache.updatedAt < STALE) { inflight?.catch(() => {}); return cache; }
  try { return await inflight; } catch (e) { if (cache) return cache; throw e; }
}
