// Lumyth server: serves the site from public/ and a JSON API over Robinhood Chain data.
// Listens on 127.0.0.1 only. It never holds user keys: swaps are built here and signed in the user's wallet.
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { ENV, ROOT } from './env.js';
import * as market from './market.js';
import { activeCurve } from './pons.js';
import { client, CHAIN, ADDR, ethUsd, tokenMeta, balances, botAccount, checkAddress, httpError } from './chain.js';
import { livePrice, quote, buildSwap, swapInfo } from './route.js';
import * as rules from './rules.js';
import { chat, snapshot } from './agent.js';
import { kols } from './social.js';
import * as ws from './workspaces.js';
import * as tape from './tape.js';
import * as auth from './auth.js';
import { showcase } from './showcase.js';
import * as acct from './signup.js';
import { listSignups, removeSignup, signupsCsv } from './signup.js';

const PUBLIC = path.join(ROOT, 'public');
const TYPES = { '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.json': 'application/json', '.woff2': 'font/woff2' };

const json = (res, status, body, extra = {}) => {
  const s = JSON.stringify(body, (_, v) => (typeof v === 'bigint' ? v.toString() : v));
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra });
  res.end(s);
};
async function readBody(req) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > 200000) throw httpError(413, 'Body too large'); chunks.push(c); }
  if (!chunks.length) return {};
  let body; try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* answered below */ }
  if (!body || typeof body !== 'object') throw httpError(400, 'Body must be JSON');
  return body;
}

const routes = [];
// What a signed-in member may call: market data, quotes and swaps they sign in their own wallet, and the agent.
// Automations, orders, the engine log and sign-ups stay with the owner.
const MEMBER_ROUTES = /^(GET \/api\/(status|search|top|token\/[^/]+|price\/[^/]+|candles|traders|trades|balances|route|holders|kols|workspaces)|POST \/api\/(quote|tx\/build|agent)|PUT \/api\/workspaces)$/;
const on = (method, pattern, fn) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), fn });

on('GET', '/api/status', async ({ req }) => {
  const [block, eth] = await Promise.all([client.getBlockNumber(), ethUsd().catch(() => null)]);
  const bot = ENV.AUTO_EXECUTE ? botAccount() : null;
  return {
    chain: { id: CHAIN.id, name: CHAIN.name, explorer: CHAIN.blockExplorers.default.url, block, rpc: new URL(ENV.RPC_URL).host }, ethUsd: eth,
    contracts: ADDR, autoExecute: !!bot, bot: bot ? { address: bot.account.address, maxTradeEth: ENV.MAX_TRADE_ETH, dailyMaxEth: ENV.DAILY_MAX_ETH } : null,
    data: market.sources(),
    role: auth.allowed(req) ? 'owner' : 'member',
    agent: { model: ENV.ANTHROPIC_MODEL, credentials: !!process.env.ANTHROPIC_API_KEY || 'auto' },
  };
});
on('GET', '/api/search', async ({ q }) => (q.get('q') || '').trim() ? market.searchTokens(q.get('q').trim().slice(0, 64)) : []);
on('GET', '/api/top', async () => market.topPools());
const NOT_TOKEN = /returned no data \("0x"\)/; // the chain's answer when an address has no token contract
on('GET', '/api/token/:addr', async ({ p }) => {
  const token = checkAddress(p.addr);
  const [snap, pools, meta, info] = await Promise.all([snapshot(token, { light: true }), market.tokenPools(token).catch(() => []), tokenMeta(token).catch(e => (NOT_TOKEN.test(e.message) ? false : null)), market.tokenInfo(token, { withHolders: false }).catch(() => null)]);
  if (meta === false && !snap.symbol) throw httpError(404, 'This address is not a token on Robinhood Chain');
  return { ...snap, symbol: snap.symbol || meta?.symbol, name: snap.name || meta?.name, decimals: meta?.decimals, totalSupply: meta?.totalSupply, pools: pools.slice(0, 6), image: info?.image || null };
});
on('GET', '/api/price/:addr', async ({ p }) => (await livePrice(p.addr)) || (() => { throw httpError(404, 'No pool to read a price from'); })());
// The pools a swap of this token would go through, plus its on-chain price. null route: it cannot be swapped here.
on('GET', '/api/route', async ({ q }) => {
  const token = checkAddress(q.get('token')), route = await swapInfo(token);
  return { route, price: route ? await livePrice(token).catch(() => null) : null };
});
// A pool is a contract address (Uniswap v2/v3) or a 32-byte pool id (Uniswap v4).
const checkPool = v => (/^0x[0-9a-fA-F]{64}$/.test(v || '') ? v.toLowerCase() : checkAddress(v));
on('GET', '/api/candles', async ({ q }) => market.candles(q.get('pool') ? checkPool(q.get('pool')) : null, checkAddress(q.get('token')), {
  timeframe: ['minute', 'hour', 'day'].includes(q.get('tf')) ? q.get('tf') : 'minute', aggregate: Number(q.get('agg')) || 5, limit: Math.min(1000, Number(q.get('limit')) || 120), wide: true,
}));
on('GET', '/api/traders', async ({ q }) => (await market.topTraders(checkAddress(q.get('token')), q.get('by') || 'profit')) || (() => { throw httpError(404, 'Top traders are not set up on this server'); })());
on('GET', '/api/holders', async ({ q }) => market.holders(checkAddress(q.get('token'))));
on('GET', '/api/kols', async ({ q }) => kols(q.get('token')));
// Workspaces belong to whoever is signed in: the owner, or a member by email.
const who = req => (auth.allowed(req) ? 'owner' : 'm:' + acct.member(req.headers.cookie).email);
on('GET', '/api/workspaces', async ({ req }) => ws.list(who(req)));
on('PUT', '/api/workspaces', async ({ req, body }) => ws.put(who(req), body.items));
// Trades come from the on-chain tape (live, no rate limit); GeckoTerminal fills in what happened before it started.
on('GET', '/api/trades', async ({ q }) => {
  const token = checkAddress(q.get('token')), curve = await activeCurve(token).catch(() => null);
  if (!curve && !q.get('pool')) return [];
  const pool = curve ? curve.curve : checkPool(q.get('pool'));
  let live;
  if (curve) {
    const eth = BigInt(curve.pair) === 0n;
    const [meta, usd] = await Promise.all([tokenMeta(curve.pair), eth ? ethUsd() : livePrice(curve.pair).then(p => p?.priceUsd)]);
    live = usd ? await tape.curveTrades(pool, token, { decimals: meta.decimals, usd, eth }).catch(() => null) : null;
  } else {
    const ref = (await market.tokenPools(token).catch(() => []))[0]?.priceUsd ?? (await livePrice(token).catch(() => null))?.priceUsd;
    live = await tape.trades(pool, token, ref).catch(() => null);
  }
  const needOld = !live || !live.length || live[0].t > Date.now() - 2 * 3600e3 && tape.coversSince() > Date.now() - 2 * 3600e3;
  if (!needOld) return live;
  let old = [];
  try { old = await market.trades(pool, token); } catch (e) { if (!live || !live.length) throw e; }
  if (!live) return old;
  const cut = live.length ? Math.min(live[0].t, tape.coversSince()) : tape.coversSince();
  return old.filter(x => x.t < cut).concat(live).slice(-300);
});
on('GET', '/api/balances', async ({ q }) => balances(q.get('owner'), q.get('token')));
on('POST', '/api/quote', async ({ body }) => {
  const r = await quote(body);
  return { side: r.side, amountIn: r.amountInFmt, amountOut: r.amountOutFmt, symbol: r.token.symbol, route: r.route };
});
on('POST', '/api/tx/build', async ({ body }) => buildSwap({ token: body.token, side: body.side === 'sell' ? 'sell' : 'buy', amount: body.amount, slippageBps: Number(body.slippageBps) || 100, from: body.from, payWith: body.payWith || null }));
on('POST', '/api/agent', async ({ body, req }) => chat(Array.isArray(body.messages) ? body.messages : [], body.context || {}, { member: !auth.allowed(req) }));

on('GET', '/api/rules', async () => Promise.all(rules.listRules().map(rules.ruleStatus)));
on('POST', '/api/rules', async ({ body }) => rules.createRule(body, 'user'));
on('POST', '/api/rules/backtest', async ({ body }) => rules.backtest(body));
on('POST', '/api/rules/run', async () => { await rules.runEngine(); return { ok: true }; });
on('PATCH', '/api/rules/:id', async ({ p, body }) => rules.updateRule(p.id, body));
on('DELETE', '/api/rules/:id', async ({ p }) => { rules.deleteRule(p.id); return { ok: true }; });
on('GET', '/api/orders', async () => rules.listOrders());
on('POST', '/api/orders/:id', async ({ p, body }) => rules.settleOrder(p.id, body));
on('GET', '/api/log', async () => rules.engineLog());
on('GET', '/api/signups', async () => listSignups());
on('DELETE', '/api/signups/:email', async ({ p }) => removeSignup(decodeURIComponent(p.email)));

const ALIAS = { '/signup': '/index.html', '/forgot': '/signin.html' }; // same page, opened at its form
const zipped = new Map(); // file -> { etag, buf }
const tagOf = st => `${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}`;
// Pages link their scripts and styles as name.js?v=<version>, so browsers can keep those files without asking again.
const stamp = html => html.replace(/\b(src|href)="\/?([\w-]+\.(?:js|css))"/g, (all, attr, name) => {
  try { return `${attr}="/${name}?v=${tagOf(fs.statSync(path.join(PUBLIC, name)))}"`; } catch { return all; }
});
function serveStatic(req, res, pathname, version = null) {
  let rel = decodeURIComponent(pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      if (!path.extname(rel)) return serveStatic(req, res, rel + '.html', version); // /docs -> docs.html
      res.writeHead(404, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
      return fs.createReadStream(path.join(PUBLIC, '404.html')).pipe(res);
    }
    const ext = path.extname(file), text = /^\.(html|js|css|svg|txt|xml|json)$/.test(ext);
    const reply = (tag, read) => {
      const etag = `W/"${tag}"`;
      // A versioned file never changes and is kept for a year, pictures for a day; everything else is checked on each visit.
      const cache = version && version === tag ? 'public, max-age=31536000, immutable' : /^\.(png|jpg|svg|ico|woff2)$/.test(ext) ? 'public, max-age=86400' : 'no-cache';
      const head = { 'content-type': TYPES[ext] || 'application/octet-stream', 'cache-control': cache, etag, ...(text ? { vary: 'Accept-Encoding' } : {}) };
      if (String(req.headers['if-none-match'] || '').includes(etag)) { res.writeHead(304, head); return res.end(); }
      const send = (buf, gz) => { res.writeHead(200, { ...head, ...(gz ? { 'content-encoding': 'gzip' } : {}), 'content-length': buf.length }); res.end(buf); };
      const gzip = text && /\bgzip\b/.test(req.headers['accept-encoding'] || ''), hit = zipped.get(file);
      if (gzip && hit?.etag === etag) return send(hit.buf, true);
      read((e, raw) => {
        if (e) { res.writeHead(500); return res.end(); }
        if (!gzip) return send(raw);
        zlib.gzip(raw, (e2, buf) => { if (e2) return send(raw); zipped.set(file, { etag, buf }); send(buf, true); });
      });
    };
    if (ext !== '.html') return reply(tagOf(st), cb => fs.readFile(file, cb));
    fs.readFile(file, 'utf8', (e, html) => {
      if (e) { res.writeHead(500); return res.end(); }
      const raw = Buffer.from(stamp(html));
      reply(crypto.createHash('sha1').update(raw).digest('base64url').slice(0, 16), cb => cb(null, raw));
    });
  });
}

// One bad request must never stop the server for everyone else.
const server = http.createServer((req, res) => handle(req, res).catch(e => {
  const bad = e instanceof URIError || /^ERR_INVALID_(URL|ARG_VALUE)$/.test(e.code);
  if (!bad) console.error(req.method, String(req.url).split('?')[0].slice(0, 120), e.message);
  if (res.headersSent) return res.end();
  res.writeHead(bad ? 400 : 500, { 'content-type': 'text/plain; charset=utf-8' }); res.end(bad ? 'Bad request' : 'Something went wrong');
}));
async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  if (!url.pathname.startsWith('/api/')) {
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
    // One clean address per page: /docs.html and /docs/ both move to /docs, /index.html to /.
    const clean = url.pathname.replace(/^\/+/, '/').replace(/\.html$/, '').replace(/^\/index$/, '/').replace(/(.)\/+$/, '$1');
    if (clean !== url.pathname) { res.writeHead(301, { location: clean + url.search }); return res.end(); }
    // The desk page needs a session; landing, docs and assets stay public.
    if (url.pathname === '/signups' && !auth.allowed(req)) { res.writeHead(302, { location: '/login' }); return res.end(); }
    // The desk opens for the owner (desk password) and for signed-in members (market data, own-wallet swaps, agent).
    if (url.pathname === '/app' && !auth.allowed(req) && !acct.member(req.headers.cookie)) { res.writeHead(302, { location: '/signin?next=desk' }); return res.end(); }
    if (url.pathname === '/account' && !acct.member(req.headers.cookie)) { res.writeHead(302, { location: '/signin' }); return res.end(); }
    return serveStatic(req, res, ALIAS[url.pathname] || url.pathname, url.searchParams.get('v'));
  }
  // Only same-origin pages may call the API (the browser sends Origin on cross-site requests).
  const origin = req.headers.origin;
  let originHost = null; try { originHost = origin && new URL(origin).host; } catch {}
  if (origin && originHost !== req.headers.host) return json(res, 403, { error: 'Cross-origin requests are not allowed' });
  if (url.pathname === '/api/login' && req.method === 'POST') {
    try { const body = await readBody(req); return json(res, 200, { ok: true }, { 'set-cookie': await auth.login(req, body.password) }); }
    catch (e) { return json(res, e.status || 400, { error: e.message }); }
  }
  if (url.pathname === '/api/logout' && req.method === 'POST') return json(res, 200, { ok: true }, { 'set-cookie': auth.logoutCookie(req) });
  // Public, cached data for the landing-page desk (no login).
  if (url.pathname === '/api/public/showcase' && req.method === 'GET') {
    try { return json(res, 200, await showcase()); } catch (e) { return json(res, 502, { error: 'Showcase unavailable' }); }
  }
  // Member accounts (public): sign-up by email, password set/reset by emailed link, sign-in.
  const secure = req.headers['x-forwarded-proto'] === 'https', ip = auth.clientIp(req);
  const ACCOUNT = {
    'POST /api/public/signup': b => acct.signup(ip, b.email),
    'POST /api/account/forgot': b => acct.forgot(ip, b.email),
    'POST /api/account/reset': b => acct.reset(ip, b.token, b.password, secure),
    'POST /api/account/login': b => acct.login(ip, b.email, b.password, secure),
    'POST /api/account/password': b => acct.changePassword(req.headers.cookie, b.current, b.next, secure),
    'POST /api/account/delete': b => acct.deleteAccount(req.headers.cookie, b.password, secure),
    'POST /api/account/logout': () => ({ body: { ok: true }, cookie: acct.clearCookie(secure) }),
    'GET /api/account/me': () => acct.me(req.headers.cookie),
    // for public pages: always 200, so visitors who are not signed in see no error
    'GET /api/account/session': () => {
      const m = acct.member(req.headers.cookie), owner = auth.allowed(req);
      return { signedIn: owner || !!m, role: owner ? 'owner' : m ? 'member' : null, email: m ? m.email : null };
    },
  }[req.method + ' ' + url.pathname];
  if (ACCOUNT) {
    try {
      const out = await ACCOUNT(req.method === 'POST' ? await readBody(req) : {});
      return out && out.cookie ? json(res, 200, out.body, { 'set-cookie': out.cookie }) : json(res, 200, out);
    } catch (e) {
      if (!e.status) console.error('account', url.pathname, e.message);
      return json(res, e.status || 500, { error: e.status ? e.message : 'Something went wrong' });
    }
  }
  const owner = auth.allowed(req), mem = owner ? null : acct.member(req.headers.cookie);
  if (!owner && !(mem && MEMBER_ROUTES.test(req.method + ' ' + url.pathname))) {
    return json(res, mem ? 403 : 401, { error: mem ? 'Only the desk owner can use this' : 'Login required' });
  }
  if (mem && url.pathname === '/api/agent') {
    try { acct.agentQuota(mem.email); } catch (e) { return json(res, e.status, { error: e.message }); }
  }
  if (url.pathname === '/api/signups.csv' && req.method === 'GET') {
    res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="lumyth-signups.csv"', 'cache-control': 'no-store' });
    return res.end(signupsCsv());
  }
  for (const r of routes) {
    if (r.method !== req.method) continue;
    const m = url.pathname.match(r.re); if (!m) continue;
    try {
      const body = req.method === 'GET' ? {} : await readBody(req);
      const out = await r.fn({ q: url.searchParams, p: m.groups || {}, body, req });
      if (out instanceof Error) throw out;
      return json(res, 200, out);
    } catch (e) {
      if (NOT_TOKEN.test(e.message)) return json(res, 404, { error: 'This address is not a token on Robinhood Chain' });
      const status = e.status || (/429|rate/i.test(e.message) ? 429 : 502);
      if (status >= 500) console.error(req.method, url.pathname, e.shortMessage || e.message);
      return json(res, status, { error: String(e.shortMessage || e.message).split('\n')[0].slice(0, 300) });
    }
  }
  json(res, 404, { error: 'No such endpoint' });
}

// Keeps the home page figures ready, so nobody waits for them.
const warm = () => showcase().then(() => 9 * 60e3, () => 30e3).then(ms => setTimeout(warm, ms).unref());
warm();
tape.start();
server.listen(ENV.PORT, '127.0.0.1', () => {
  console.log(`Lumyth on http://localhost:${ENV.PORT}  (Robinhood Chain ${CHAIN.id} via ${new URL(ENV.RPC_URL).host})`);
  if (ENV.AUTO_EXECUTE) console.log(botAccount() ? `AUTO_EXECUTE on: bot ${botAccount().account.address}, max ${ENV.MAX_TRADE_ETH} ETH/trade, ${ENV.DAILY_MAX_ETH} ETH/day` : 'AUTO_EXECUTE is true but BOT_PRIVATE_KEY is empty: live rules will queue orders for signing.');
  if (!auth.enabled()) console.log('DESK_PASSWORD is empty: the desk only opens for direct local requests, never through a proxy.');
  rules.startEngine();
});
