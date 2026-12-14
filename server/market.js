// Market data for Robinhood Chain. With MARKET_API_KEY set, that API (feed.js) is the main source (token info, candles, holders,
// traders, search); GeckoTerminal and DexScreener stay as the fallback and still supply the trade tape, which
// it does not offer. Everything is cached; GeckoTerminal's free tier allows ~30 calls a minute, so
// calls go through a small queue that keeps under that and serves the last good copy when a call fails.
import * as feed from './feed.js';
import { launch } from './pons.js';
const GT = 'https://api.geckoterminal.com/api/v2';
const DS = 'https://api.dexscreener.com';
const NET = 'robinhood';
const HEADERS = { accept: 'application/json', 'user-agent': 'lumyth/0.1' };

const cache = new Map(); // key -> { t, v }
const inflight = new Map();
let stamps = []; // GeckoTerminal call times (ms)
const GT_PER_MIN = 20;
let pauseUntil = 0; // set when GeckoTerminal answers 429
const sleep = ms => new Promise(r => setTimeout(r, ms));

const busy = () => Object.assign(new Error('GeckoTerminal is busy (rate limit); retrying shortly'), { status: 429 });
// Wait for a GeckoTerminal slot, but never for long: a desk waiting 45 s on a queue feels broken, so past
// a few seconds the call fails fast and the desk retries on its next poll (or shows the last good copy).
async function gtSlot(maxWaitMs = 4000) {
  const until = Date.now() + maxWaitMs;
  for (;;) {
    const now = Date.now();
    stamps = stamps.filter(t => now - t < 60000);
    const free = Math.max(pauseUntil, stamps.length < GT_PER_MIN ? now : stamps[0] + 60050);
    if (free <= now) { stamps.push(now); return; }
    if (free > until) throw busy();
    await sleep(free - now);
  }
}

async function getJson(url, ttlMs, { gecko = false } = {}) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.t < ttlMs) return hit.v;
  const p = inflight.get(url) || fetchJson(url, gecko, hit);
  // Stale-while-revalidate: a recent copy answers at once while a fresh one loads in the background,
  // so a rate-limited GeckoTerminal never keeps the desk waiting.
  if (hit && Date.now() - hit.t < Math.max(ttlMs * 10, 300000)) { p.catch(() => {}); return hit.v; }
  return p;
}

function fetchJson(url, gecko, hit) {
  const p = (async () => {
    try {
      if (gecko) await gtSlot();
      const r = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(8000) });
      if (r.status === 429) {
        if (gecko) { pauseUntil = Date.now() + 20000; throw busy(); } // back off without holding the request open
        throw Object.assign(new Error('DexScreener is rate-limiting requests; retrying shortly'), { status: 429 });
      }
      if (!r.ok) throw Object.assign(new Error(`${gecko ? 'GeckoTerminal' : 'DexScreener'} answered ${r.status}`), { status: r.status === 404 ? 404 : 502 });
      const v = await r.json();
      cache.set(url, { t: Date.now(), v });
      return v;
    } catch (e) {
      if (hit) return hit.v; // stale is better than nothing
      throw e;
    } finally { inflight.delete(url); }
  })();
  inflight.set(url, p);
  return p;
}

const n = x => (x === null || x === undefined || x === '' ? null : Number(x));
const lower = a => (a || '').toLowerCase();

/** Search tokens on Robinhood Chain (DexScreener), best pair per token, sorted by liquidity. */
export async function searchTokens(query) {
  if (feed.enabled()) {
    try { const r = await feed.search(query); if (r.length) return r.slice(0, 12); } catch { /* fall back */ }
  }
  const j = await getJson(`${DS}/latest/dex/search?q=${encodeURIComponent(query)}`, 60000);
  const byToken = new Map();
  for (const p of j.pairs || []) {
    if (p.chainId !== NET) continue;
    const t = p.baseToken; const k = lower(t.address);
    const cur = byToken.get(k);
    if (!cur || (p.liquidity?.usd || 0) > (cur.liquidityUsd || 0)) {
      byToken.set(k, { address: t.address, symbol: t.symbol, name: t.name, priceUsd: n(p.priceUsd), liquidityUsd: p.liquidity?.usd || 0, volume24h: p.volume?.h24 || 0, change24h: p.priceChange?.h24 ?? null, pair: p.pairAddress, dex: p.dexId + (p.labels ? ' ' + p.labels.join('/') : '') });
    }
  }
  return [...byToken.values()].sort((a, b) => b.liquidityUsd - a.liquidityUsd).slice(0, 12);
}

/** Top pools on the network by 24h volume (GeckoTerminal). */
export async function topPools() {
  const j = await getJson(`${GT}/networks/${NET}/pools?page=1&sort=h24_volume_usd_desc`, 120000, { gecko: true });
  return (j.data || []).map(poolSummary);
}

/** Pools with the most transactions in 24h: a better signal of real trading than raw volume, which wash trades inflate. */
export async function activePools() {
  const j = await getJson(`${GT}/networks/${NET}/pools?page=1&sort=h24_tx_count_desc`, 120000, { gecko: true });
  return (j.data || []).map(poolSummary);
}

function poolSummary(d) {
  const a = d.attributes, rel = d.relationships || {};
  const base = (rel.base_token?.data?.id || '').replace(NET + '_', '');
  const quote = (rel.quote_token?.data?.id || '').replace(NET + '_', '');
  return {
    pool: a.address, name: a.name, dex: rel.dex?.data?.id || '', base, quote,
    priceUsd: n(a.base_token_price_usd), priceQuote: n(a.base_token_price_quote_token),
    fdvUsd: n(a.fdv_usd), mcapUsd: n(a.market_cap_usd), liquidityUsd: n(a.reserve_in_usd),
    volume: { h1: n(a.volume_usd?.h1), h6: n(a.volume_usd?.h6), h24: n(a.volume_usd?.h24) },
    change: { m5: n(a.price_change_percentage?.m5), h1: n(a.price_change_percentage?.h1), h6: n(a.price_change_percentage?.h6), h24: n(a.price_change_percentage?.h24) },
    txns: a.transactions?.h24 || null, createdAt: a.pool_created_at,
  };
}

/** The token's most liquid pool, plus the token's own info. */
export async function tokenPools(token) {
  if (feed.enabled()) {
    try {
      const i = await feed.tokenInfo(token);
      // For a token still on its Pons curve the feed names the token itself as the pool; the curve contract is the real one.
      if (i.pool?.address && lower(i.pool.address) === lower(token)) i.pool = { ...i.pool, address: (await launch(token).catch(() => null))?.curve || i.pool.address };
      if (i.pool?.address) return [{
        pool: i.pool.address.toLowerCase(), name: `${i.symbol} / ${i.pool.quoteSymbol || '?'}`, dex: i.pool.dex || '', base: i.address, quote: i.pool.quote || '',
        priceUsd: i.priceUsd, priceQuote: null, fdvUsd: i.fdvUsd, mcapUsd: i.mcapUsd, liquidityUsd: i.pool.liquidityUsd ?? i.liquidityUsd,
        volume: i.volume, change: i.change, txns: i.txns, createdAt: i.pool.createdAt ? new Date(i.pool.createdAt * 1000).toISOString() : null, source: 'feed',
      }];
    } catch { /* fall back */ }
  }
  try {
    const j = await getJson(`${GT}/networks/${NET}/tokens/${lower(token)}/pools?page=1`, 120000, { gecko: true });
    const out = (j.data || []).map(poolSummary).filter(p => lower(p.base) === lower(token) || lower(p.quote) === lower(token));
    if (out.length) return out.sort((a, b) => (b.liquidityUsd || 0) - (a.liquidityUsd || 0));
  } catch { /* GeckoTerminal busy: fall back to DexScreener */ }
  const d = await getJson(`${DS}/tokens/v1/${NET}/${token}`, 60000);
  return (Array.isArray(d) ? d : []).filter(p => p.chainId === NET).map(p => ({
    pool: lower(p.pairAddress), name: `${p.baseToken.symbol} / ${p.quoteToken.symbol}`, dex: p.dexId + (p.labels ? '-' + p.labels.join('/') : ''),
    base: p.baseToken.address, quote: p.quoteToken.address, priceUsd: n(p.priceUsd), priceQuote: n(p.priceNative),
    fdvUsd: n(p.fdv), mcapUsd: n(p.marketCap), liquidityUsd: n(p.liquidity?.usd),
    volume: { h1: n(p.volume?.h1), h6: n(p.volume?.h6), h24: n(p.volume?.h24) },
    change: { m5: n(p.priceChange?.m5), h1: n(p.priceChange?.h1), h6: n(p.priceChange?.h6), h24: n(p.priceChange?.h24) },
    txns: p.txns?.h24 || null, createdAt: p.pairCreatedAt ? new Date(p.pairCreatedAt).toISOString() : null,
  })).filter(p => lower(p.base) === lower(token)).sort((a, b) => (b.liquidityUsd || 0) - (a.liquidityUsd || 0));
}

/** A token's Uniswap v4 pools as [pool id, liquidity in USD], from DexScreener plus the feed's main pool. */
export async function v4Pairs(token) {
  const isId = a => /^0x[0-9a-f]{64}$/i.test(a || ''), out = new Map();
  const [d, i] = await Promise.all([getJson(`${DS}/token-pairs/v1/${NET}/${token}`, 120000).catch(() => []), feed.enabled() ? feed.tokenInfo(token).catch(() => null) : null]);
  for (const p of Array.isArray(d) ? d : []) if (isId(p.pairAddress)) out.set(lower(p.pairAddress), n(p.liquidity?.usd) || 0);
  if (isId(i?.pool?.address) && !out.has(lower(i.pool.address))) out.set(lower(i.pool.address), i.pool.liquidityUsd || i.liquidityUsd || 0);
  return out;
}

/** Holder count and how the supply is spread over the largest wallets. feed only: GeckoTerminal's shares do not add up for some tokens. */
export async function holders(token) {
  if (!feed.enabled()) return { enabled: false, count: null, distribution: null };
  const [list, info] = await Promise.all([feed.holders(token), feed.tokenInfo(token).catch(() => null)]);
  return { enabled: true, count: info?.holderCount ?? null, distribution: list.length ? feed.distribution(list) : null };
}

/** The holder list is a heavy call; `withHolders: false` leaves it out so the token itself loads at once. */
export async function tokenInfo(token, { withHolders = true } = {}) {
  if (feed.enabled()) {
    try {
      const [i, hs] = await Promise.all([feed.tokenInfo(token), withHolders ? feed.holders(token).catch(() => null) : null]);
      return {
        address: i.address, symbol: i.symbol, name: i.name, decimals: i.decimals, priceUsd: i.priceUsd, fdvUsd: i.fdvUsd, mcapUsd: i.mcapUsd,
        totalSupply: null, image: i.image, holders: { count: i.holderCount, distribution: hs?.length ? feed.distribution(hs) : null, top: hs ? hs.slice(0, 20) : null },
        gtScore: null, websites: i.links.website ? [i.links.website] : [], twitter: i.links.twitter, stat: i.stat, wallets: i.wallets, creator: i.creator,
        flow1h: i.flow1h, source: 'feed',
      };
    } catch { /* fall back */ }
  }
  const [t, info] = await Promise.all([
    getJson(`${GT}/networks/${NET}/tokens/${lower(token)}`, 300000, { gecko: true }),
    getJson(`${GT}/networks/${NET}/tokens/${lower(token)}/info`, 600000, { gecko: true }).catch(() => null),
  ]);
  const a = t.data.attributes, ia = info?.data?.attributes || {};
  return {
    address: a.address, symbol: a.symbol, name: a.name, decimals: a.decimals, priceUsd: n(a.price_usd),
    fdvUsd: n(a.fdv_usd), mcapUsd: n(a.market_cap_usd), totalSupply: a.normalized_total_supply ? Number(a.normalized_total_supply) : null,
    image: ia.image_url || a.image_url || null,
    holders: null, // feed only, see holders()
    gtScore: ia.gt_score ?? null, websites: ia.websites || [], twitter: ia.twitter_handle || null,
  };
}

/**
 * 5-minute (or other) candles, oldest first, in USD. They come from the feed; GeckoTerminal is only used when the
 * server has no market API key, or for the public landing page (`anySource`).
 */
export async function candles(pool, token, { timeframe = 'minute', aggregate = 5, limit = 120, anySource = false, wide = false } = {}) {
  if (feed.enabled()) {
    try { const cs = await feed.candles(token, { timeframe, aggregate, limit, wide }); if (cs.length || !anySource) return cs.slice(-limit); } catch (e) { if (!anySource) throw e; }
  }
  if (!pool) return [];
  const url = `${GT}/networks/${NET}/pools/${lower(pool)}/ohlcv/${timeframe}?aggregate=${aggregate}&limit=${limit}&currency=usd&token=${lower(token)}`;
  const j = await getJson(url, 60000, { gecko: true });
  return (j.data?.attributes?.ohlcv_list || []).map(r => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4], v: r[5] })).sort((a, b) => a.t - b.t);
}

/** Last ~300 trades in a pool: who, side, size in USD. */
export async function trades(pool, token) {
  let j;
  try { j = await getJson(`${GT}/networks/${NET}/pools/${lower(pool)}/trades?token=${lower(token)}`, 30000, { gecko: true }); }
  catch (e) { if (e.status === 404) return []; throw e; } // a pool too new for GeckoTerminal simply has no history there
  return (j.data || []).map(d => {
    const a = d.attributes;
    return { t: Date.parse(a.block_timestamp), tx: a.tx_hash, from: a.tx_from_address, side: a.kind, usd: n(a.volume_in_usd), priceUsd: n(a.kind === 'buy' ? a.price_to_in_usd : a.price_from_in_usd) };
  }).sort((a, b) => a.t - b.t);
}

export async function poolInfo(pool) {
  const j = await getJson(`${GT}/networks/${NET}/pools/${lower(pool)}`, 30000, { gecko: true });
  return poolSummary(j.data);
}

/** Top traders by profit (feed only: GeckoTerminal has no per-wallet PnL). */
export async function topTraders(token, orderBy = 'profit') {
  if (!feed.enabled()) return null;
  return feed.traders(token, ['profit', 'buy_volume_cur', 'sell_volume_cur', 'unrealized_profit'].includes(orderBy) ? orderBy : 'profit', 100); // same size as the KOL pane, so both share one cached call
}

/** Which providers are in use, for the status bar. */
export const sources = () => (feed.enabled() ? { main: 'feed', tape: 'geckoterminal' } : { main: 'geckoterminal', tape: 'geckoterminal' });
