// Client for the market data API (read-only routes) set in MARKET_API_URL and MARKET_API_KEY.
// Auth for these routes is the API key in X-APIKEY plus a fresh timestamp and client_id on every call.
// No trading routes are used here: swaps stay in the user's own wallet.
import crypto from 'node:crypto';
import './env.js';

const HOST = (process.env.MARKET_API_URL || '').replace(/\/+$/, '');
const CHAIN = 'robinhood';

export const enabled = () => !!(HOST && process.env.MARKET_API_KEY);

// The API rate-limits per key with a leaky bucket (Free plan: rate 5, capacity 5; heavier routes cost more).
// Keep a matching bucket here so the desk's polling never trips the limit, and stop after a 429 until reset.
const RATE = Number(process.env.MARKET_API_RATE || 5), CAP = Number(process.env.MARKET_API_CAPACITY || 5);
let level = 0, last = Date.now(), pauseUntil = 0, line = Promise.resolve(), waiting = 0;
const MAX_WAIT_MS = 12000, DRAIN = RATE * 0.8;
const sleep = ms => new Promise(r => setTimeout(r, ms));
// These messages reach the page, so they leave the service unnamed; the log has the details.
const limited = () => Object.assign(new Error('Market data is busy (rate limit); retrying shortly'), { status: 429 });
const broken = detail => { console.error('market API:', detail); return Object.assign(new Error('Market data is not available right now'), { status: 502 }); };
// Calls go out in the order they came: a heavy one (holders, traders) would otherwise wait forever behind light ones.
// The bucket drains a little slower than the API's, so network jitter never bunches two calls over the limit; going
// over gets the server's IP banned for up to 5 minutes, and every call made during a ban extends it.
function slot(docWeight) {
  // Measured 2026-12-13: x-ratelimit-remaining drops by one more than the documented weight on every call.
  const weight = Math.min(CAP, docWeight + 1);
  if (waiting / DRAIN * 1000 > MAX_WAIT_MS) return Promise.reject(limited());
  waiting += weight;
  const turn = line.then(async () => {
    const drain = () => { const now = Date.now(); level = Math.max(0, level - ((now - last) / 1000) * DRAIN); last = now; };
    drain();
    const over = level + weight - CAP;
    if (over > 0) { await sleep(Math.ceil(over / DRAIN * 1000) + 20); drain(); }
    if (Date.now() < pauseUntil) throw limited();
    level += weight;
  }).finally(() => { waiting -= weight; });
  line = turn.catch(() => {});
  return turn;
}

const cache = new Map(), inflight = new Map();

async function call(method, path, query = {}, { body = null, ttl = 30000, weight = 1, key: ownKey = null } = {}) {
  if (!enabled()) throw Object.assign(new Error('This data is not set up on this server'), { status: 503 });
  const key = ownKey || method + path + JSON.stringify(query) + JSON.stringify(body);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < ttl) return hit.v;
  const fresh = hit && Date.now() - hit.t < Math.max(ttl * 10, 300000);
  if (inflight.has(key)) return fresh ? hit.v : inflight.get(key);
  const p = (async () => {
    try {
      await slot(weight);
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries({ ...query, timestamp: Math.floor(Date.now() / 1000), client_id: crypto.randomUUID() })) {
        if (v !== undefined && v !== null) qs.set(k, String(v));
      }
      const r = await fetch(`${HOST}${path}?${qs}`, {
        method, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000),
        headers: { 'X-APIKEY': process.env.MARKET_API_KEY, 'Content-Type': 'application/json', 'User-Agent': 'lumyth/0.1' },
      });
      const text = await r.text();
      let j; try { j = JSON.parse(text); } catch { throw broken(`answered ${r.status} (not JSON)`); }
      if (r.status === 429 || /RATE_LIMIT/.test(j.error || '')) {
        const reset = Number(j.reset_at || r.headers.get('x-ratelimit-reset')) || Math.floor(Date.now() / 1000) + 30;
        pauseUntil = reset * 1000 + 1000;
        throw limited();
      }
      if (r.status === 401 || r.status === 403) throw broken(`refused the key (${r.status} ${j.error || j.message || ''}). Check MARKET_API_KEY; only IPv4 is accepted.`);
      if (j.code !== 0) throw broken(j.message || j.error || 'error ' + j.code);
      cache.set(key, { t: Date.now(), v: j.data });
      return j.data;
    } catch (e) {
      if (hit) return hit.v; // a stale copy beats an empty pane
      throw e;
    } finally { inflight.delete(key); }
  })();
  inflight.set(key, p);
  // Stale-while-revalidate: a recent copy answers now; the paced refresh lands in the cache for the next call.
  if (hit && Date.now() - hit.t < Math.max(ttl * 10, 300000)) { p.catch(() => {}); return hit.v; }
  return p;
}

const n = x => (x === null || x === undefined || x === '' ? null : Number(x));
const chg = (now, then) => (now && then ? (now / then - 1) * 100 : null);

/** Token info: price, supply, liquidity, holders, main pool, volumes and the security-ish stats the API keeps. */
export async function tokenInfo(address) {
  const d = await call('GET', '/v1/token/info', { chain: CHAIN, address: address.toLowerCase() }, { ttl: 20000 });
  const pr = d.price || {}, price = n(pr.price);
  const supply = n(d.total_supply), circ = n(d.circulating_supply) ?? supply;
  return {
    address: d.address, symbol: d.symbol, name: d.name, decimals: d.decimals, image: d.logo || null,
    priceUsd: price, fdvUsd: price && supply ? price * supply : null, mcapUsd: price && circ ? price * circ : null,
    liquidityUsd: n(d.liquidity), holderCount: n(d.holder_count ?? d.stat?.holder_count), athPriceUsd: n(d.ath_price),
    volume: { h1: n(pr.volume_1h), h6: n(pr.volume_6h), h24: n(pr.volume_24h) },
    change: { m5: chg(price, n(pr.price_5m)), h1: chg(price, n(pr.price_1h)), h6: chg(price, n(pr.price_6h)), h24: chg(price, n(pr.price_24h)) },
    txns: { buys: n(pr.buys_24h), sells: n(pr.sells_24h) },
    flow1h: { buyUsd: n(pr.buy_volume_1h), sellUsd: n(pr.sell_volume_1h), buys: n(pr.buys_1h), sells: n(pr.sells_1h) },
    pool: d.pool ? { address: d.pool.pool_address, dex: d.pool.exchange, quote: d.pool.quote_address, quoteSymbol: d.pool.quote_symbol, liquidityUsd: n(d.pool.liquidity), createdAt: d.pool.creation_timestamp } : (d.biggest_pool_address ? { address: d.biggest_pool_address } : null),
    stat: d.stat ? { top10Rate: n(d.stat.top_10_holder_rate), devTeamRate: n(d.stat.dev_team_hold_rate), creatorRate: n(d.stat.creator_hold_rate), freshWalletRate: n(d.stat.fresh_wallet_rate), bundlerRate: n(d.stat.top_bundler_trader_percentage), ratRate: n(d.stat.top_rat_trader_percentage) } : null,
    wallets: d.wallet_tags_stat ? { smart: n(d.wallet_tags_stat.smart_wallets), renowned: n(d.wallet_tags_stat.renowned_wallets), sniper: n(d.wallet_tags_stat.sniper_wallets) } : null,
    creator: d.dev?.creator_address || null,
    links: { website: d.link?.website || null, twitter: d.link?.twitter_username || null, telegram: d.link?.telegram || null },
  };
}

function wallet(w) {
  return {
    wallet: w.address, name: w.name || w.twitter_username || null, handle: w.twitter_username || null, allTags: [...(w.tags || []), ...(w.maker_token_tags || [])], tags: [...(w.tags || []), ...(w.maker_token_tags || [])].slice(0, 4),
    isPool: w.addr_type === 2, exchange: w.exchange || null, sharePct: n(w.amount_percentage) != null ? n(w.amount_percentage) * 100 : null,
    usdValue: n(w.usd_value), buyUsd: n(w.buy_volume_cur), sellUsd: n(w.sell_volume_cur), buys: n(w.buy_tx_count_cur), sells: n(w.sell_tx_count_cur),
    profitUsd: n(w.profit), realizedUsd: n(w.realized_profit), unrealizedUsd: n(w.unrealized_profit), avgCost: n(w.avg_cost), lastActive: n(w.last_active_timestamp),
  };
}

/** Top 100 holders, by share of supply. */
export async function holders(address, limit = 100) {
  const d = await call('GET', '/v1/market/token_top_holders', { chain: CHAIN, address: address.toLowerCase(), limit, order_by: 'amount_percentage', direction: 'desc' }, { ttl: 120000, weight: 5 });
  return (d?.list || []).map(wallet);
}

/** Top traders of the token, by profit (default) or buy/sell volume. */
export async function traders(address, orderBy = 'profit', limit = 50) {
  const d = await call('GET', '/v1/market/token_top_traders', { chain: CHAIN, address: address.toLowerCase(), limit, order_by: orderBy, direction: 'desc' }, { ttl: 60000, weight: 5 });
  return (d?.list || []).map(wallet);
}

/** Holder share by rank band, from the top-100 list (same shape the desk already draws). */
export function distribution(list) {
  const pct = list.map(h => h.sharePct || 0);
  const s = (a, b) => pct.slice(a, b).reduce((x, y) => x + y, 0);
  const top10 = s(0, 10), b30 = s(10, 30), b50 = s(30, 50);
  return { top_10: top10, '11_30': b30, '31_50': b50, rest: Math.max(0, 100 - top10 - b30 - b50) };
}

const RES = { 'minute:1': ['1m', 60], 'minute:5': ['5m', 300], 'minute:15': ['15m', 900], 'hour:1': ['1h', 3600], 'hour:4': ['4h', 14400], 'day:1': ['1d', 86400] };

/**
 * Candles in USD, oldest first, in the same shape as the GeckoTerminal ones ({t seconds, o h l c, v USD}).
 * The API leaves out candles without trades and sends at most the last 100 of the asked period. `wide` looks much
 * further back, so a quiet token still shows its latest candles. More than 120 are read page by page.
 */
export async function candles(address, { timeframe = 'minute', aggregate = 5, limit = 120, wide = false } = {}) {
  const r = RES[`${timeframe}:${aggregate}`];
  if (!r) throw Object.assign(new Error('Unsupported timeframe'), { status: 400 });
  const now = Math.floor(Date.now() / 1000), from = now - r[1] * (wide ? Math.max(limit, 1000) : limit);
  const page = async (to, n) => parse(await call('GET', '/v1/market/token_kline', { chain: CHAIN, address: address.toLowerCase(), resolution: r[0], from: from * 1000, to: to * 1000 },
    { ttl: Math.min(60000, r[1] * 1000 / 5), weight: 2, key: ['kline', address.toLowerCase(), r[0], limit, wide, n].join(':') }));
  let out = await page(now, 0);
  for (let n = 1; limit > 120 && out.length < limit && n < 6; n++) {
    const older = (await page(out.length ? out[0].t - 1 : from, n)).filter(c => !out.length || c.t < out[0].t);
    if (!older.length) break;
    out = [...older, ...out];
  }
  return out;
}
// token_kline takes from/to in milliseconds: in seconds it answers an empty list. `volume` is USD, `amount` is tokens.
const parse = d => (d?.list || []).map(c => {
  const t = Number(c.time);
  return { t: t > 1e12 ? Math.floor(t / 1000) : t, o: n(c.open), h: n(c.high), l: n(c.low), c: n(c.close), v: n(c.volume) };
}).filter(c => c.c).sort((a, b) => a.t - b.t);

/** Token search on Robinhood Chain. */
export async function search(q) {
  const d = await call('GET', '/v1/market/search', { q, chain: CHAIN }, { ttl: 60000 });
  return (d?.coins || []).filter(c => !c.chain || c.chain === CHAIN).map(c => ({
    address: c.address, symbol: c.symbol, name: c.name, priceUsd: n(c.price), mcapUsd: n(c.mcp ?? c.market_cap),
    liquidityUsd: n(c.liquidity) || 0, volume24h: n(c.volume_24h ?? c.volume) || 0, change24h: n(c.price_change_percent ?? c.price_change_percent24h),
    holders: n(c.holder_count), pair: c.pool_address || null, dex: '',
  }));
}

/** Trending tokens on the chain over an interval (1m, 5m, 1h, 6h, 24h). */
export async function trending(interval = '24h', limit = 30) {
  const d = await call('GET', '/v1/market/rank', { chain: CHAIN, interval, order_by: 'volume', direction: 'desc', limit }, { ttl: 60000, weight: 3 });
  const list = Array.isArray(d) ? d : d?.rank || d?.list || [];
  return list.map(t => ({
    address: t.address, symbol: t.symbol, name: t.name, image: t.logo || null, priceUsd: n(t.price), mcapUsd: n(t.market_cap),
    liquidityUsd: n(t.liquidity), volumeUsd: n(t.volume), changePct: n(t.price_change_percent), swaps: n(t.swaps), holders: n(t.holder_count),
  }));
}
