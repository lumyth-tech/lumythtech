// Automation rules: store, backtest, paper engine and live engine.
//
// A rule watches one token and opens a position when its trigger fires, then closes it on stop-loss,
// take-profit or trailing stop. Modes:
//   draft  - saved only, nothing runs (the agent can only create drafts)
//   paper  - runs on live prices with a virtual position, no transactions
//   live   - when it fires, it queues an order that the user signs in their own wallet; only when the server
//            runs with AUTO_EXECUTE=true and a BOT_PRIVATE_KEY does it send the order itself, inside the caps.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ENV, ROOT } from './env.js';
import * as market from './market.js';
import { botAccount, botSend, checkAddress, httpError, ADDR } from './chain.js';
import { livePrice, buildSwap } from './route.js';

const FILE = path.join(ROOT, 'data', 'rules.json');
const COST = 0.006; // round-trip swap fee + slippage assumed in backtests and paper trading (0.6%)

let db = { rules: [], orders: [], log: [] };
try { db = { ...db, ...JSON.parse(fs.readFileSync(FILE, 'utf8')) }; } catch { /* first run */ }
function save() {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE + '.tmp', JSON.stringify(db, null, 2));
  fs.renameSync(FILE + '.tmp', FILE);
}
function log(ruleId, msg) {
  db.log.unshift({ t: Date.now(), ruleId, msg });
  db.log = db.log.slice(0, 300);
}
const id = () => crypto.randomBytes(5).toString('hex');
const today = () => new Date().toISOString().slice(0, 10);

/* ---------------- validation ---------------- */
const TRIGGERS = ['price_below', 'price_above', 'pct_move', 'whale_convergence'];
const MODES = ['draft', 'paper', 'live'];

function num(v, name, { min = -Infinity, max = Infinity, optional = false } = {}) {
  if ((v === undefined || v === null || v === '') && optional) return null;
  const x = Number(v);
  if (!Number.isFinite(x) || x < min || x > max) throw httpError(400, `${name} must be a number between ${min} and ${max}`);
  return x;
}

export function normalizeRule(input, existing = {}) {
  const r = { ...existing, ...input };
  const token = checkAddress(r.token);
  const tr = r.trigger || {};
  if (!TRIGGERS.includes(tr.type)) throw httpError(400, 'trigger.type must be one of ' + TRIGGERS.join(', '));
  const trigger = { type: tr.type };
  if (tr.type === 'price_below' || tr.type === 'price_above') trigger.value = num(tr.value, 'trigger.value (USD price)', { min: 0 });
  if (tr.type === 'pct_move') { trigger.value = num(tr.value, 'trigger.value (percent)', { min: -99, max: 1000 }); trigger.windowMin = num(tr.windowMin ?? 60, 'trigger.windowMin', { min: 5, max: 1440 }); }
  if (tr.type === 'whale_convergence') {
    trigger.minUsd = num(tr.minUsd ?? 1000, 'trigger.minUsd', { min: 1 });
    trigger.minWallets = num(tr.minWallets ?? 3, 'trigger.minWallets', { min: 1, max: 50 });
    trigger.windowMin = num(tr.windowMin ?? 30, 'trigger.windowMin', { min: 5, max: 1440 });
  }
  const ex = r.exits || {};
  const exits = {
    stopLossPct: num(ex.stopLossPct, 'exits.stopLossPct', { min: 0.5, max: 95, optional: true }),
    takeProfitPct: num(ex.takeProfitPct, 'exits.takeProfitPct', { min: 0.5, max: 10000, optional: true }),
    trailPct: num(ex.trailPct, 'exits.trailPct', { min: 0.5, max: 95, optional: true }),
  };
  const li = r.limits || {};
  const limits = {
    amountEth: num(li.amountEth ?? 0.005, 'limits.amountEth', { min: 0.00001, max: 100 }),
    dailyLossEth: num(li.dailyLossEth ?? 0.01, 'limits.dailyLossEth', { min: 0, max: 100 }),
    cooldownMin: num(li.cooldownMin ?? 60, 'limits.cooldownMin', { min: 0, max: 10080 }),
  };
  const mode = r.mode || 'draft';
  if (!MODES.includes(mode)) throw httpError(400, 'mode must be draft, paper or live');
  return {
    id: existing.id || id(), name: String(r.name || '').slice(0, 80) || `${tr.type} rule`, token, symbol: String(r.symbol || '').slice(0, 20),
    trigger, exits, limits, mode, createdBy: existing.createdBy || r.createdBy || 'user', createdAt: existing.createdAt || Date.now(),
    note: String(r.note || '').slice(0, 400),
    state: existing.state || { position: null, lastEntry: 0, realized: [], paused: false },
  };
}

/* ---------------- store ---------------- */
export const listRules = () => db.rules;
export const getRule = rid => db.rules.find(r => r.id === rid) || null;
export function createRule(input, createdBy = 'user') {
  const r = normalizeRule({ ...input, createdBy, mode: createdBy === 'agent' ? 'draft' : input.mode });
  db.rules.unshift(r); log(r.id, `created by ${createdBy} (${r.mode})`); save();
  return r;
}
export function updateRule(rid, patch) {
  const cur = getRule(rid); if (!cur) throw httpError(404, 'No such rule');
  const next = normalizeRule(patch, cur);
  if (patch.mode && patch.mode !== cur.mode) {
    next.state = { position: null, lastEntry: 0, realized: [], paused: false }; // fresh book per mode
    log(rid, `mode ${cur.mode} -> ${patch.mode}`);
  }
  Object.assign(cur, next); save();
  return cur;
}
export function deleteRule(rid) {
  const i = db.rules.findIndex(r => r.id === rid); if (i < 0) throw httpError(404, 'No such rule');
  db.rules.splice(i, 1); db.orders = db.orders.filter(o => o.ruleId !== rid || o.status !== 'pending'); save();
}
export const listOrders = () => db.orders.slice(0, 100);
export const engineLog = () => db.log.slice(0, 100);

/** The user reports what happened to a pending order after signing it (or rejecting it) in their wallet. */
export function settleOrder(oid, { status, txHash, amountOut }) {
  const o = db.orders.find(x => x.id === oid); if (!o) throw httpError(404, 'No such order');
  if (o.status !== 'pending') throw httpError(409, 'Order already ' + o.status);
  if (!['filled', 'rejected'].includes(status)) throw httpError(400, 'status must be filled or rejected');
  o.status = status; o.txHash = txHash || null; o.settledAt = Date.now();
  const r = getRule(o.ruleId);
  if (r && status === 'filled') applyFill(r, o, Number(amountOut) || o.expectedOut);
  if (r && status === 'rejected' && o.side === 'buy') r.state.lastEntry = 0;
  log(o.ruleId, `order ${o.side} ${status}${txHash ? ' ' + txHash : ''}`); save();
  return o;
}

function applyFill(r, o, amountOut) {
  if (o.side === 'buy') r.state.position = { qty: amountOut, entryPx: o.priceUsd, entryEth: o.amountEth, peak: o.priceUsd, t: Date.now() };
  else if (r.state.position) {
    const p = r.state.position, outEth = amountOut;
    r.state.realized.push({ t: Date.now(), pnlEth: outEth - p.entryEth, pct: (o.priceUsd / p.entryPx - 1) * 100, reason: o.reason });
    r.state.position = null;
  }
}

/* ---------------- signals ---------------- */
async function poolFor(token) {
  const pools = await market.tokenPools(token);
  if (!pools.length) throw httpError(404, 'No pool found for this token on GeckoTerminal');
  return pools[0];
}

async function currentPrice(token) {
  const lp = await livePrice(token).catch(() => null); // on-chain first
  if (lp && lp.priceUsd) return { price: lp.priceUsd, source: 'on-chain' };
  const p = await poolFor(token);
  return { price: p.priceUsd, source: 'geckoterminal' };
}

/** Does the trigger fire now? Returns { fire, why, price }. */
async function evaluate(r) {
  const { price } = await currentPrice(r.token);
  const t = r.trigger;
  if (t.type === 'price_below') return { fire: price <= t.value, why: `price $${fmt(price)} <= $${fmt(t.value)}`, price };
  if (t.type === 'price_above') return { fire: price >= t.value, why: `price $${fmt(price)} >= $${fmt(t.value)}`, price };
  const pool = await poolFor(r.token);
  if (t.type === 'pct_move') {
    const cs = await market.candles(pool.pool, r.token, { timeframe: 'minute', aggregate: 5, limit: Math.ceil(t.windowMin / 5) + 2 });
    const past = cs.find(c => c.t * 1000 >= Date.now() - t.windowMin * 60000) || cs[0];
    if (!past) return { fire: false, why: 'no candles', price };
    const ch = (price / past.o - 1) * 100;
    return { fire: t.value >= 0 ? ch >= t.value : ch <= t.value, why: `moved ${ch.toFixed(2)}% in ${t.windowMin}m`, price };
  }
  if (t.type === 'whale_convergence') {
    const tr = await market.trades(pool.pool, r.token);
    const w = whales(tr, Date.now(), t);
    return { fire: w.length >= t.minWallets, why: `${w.length} wallets bought >= $${t.minUsd} in ${t.windowMin}m`, price, wallets: w };
  }
  return { fire: false, why: 'unknown trigger', price };
}

function whales(trades, now, t) {
  const by = new Map();
  for (const x of trades) {
    if (x.side !== 'buy' || x.t < now - t.windowMin * 60000 || x.t > now) continue;
    by.set(x.from, (by.get(x.from) || 0) + (x.usd || 0));
  }
  return [...by.entries()].filter(([, usd]) => usd >= t.minUsd).map(([wallet, usd]) => ({ wallet, usd: Math.round(usd) }));
}

/** Which exit, if any, is hit at `price` for an open position (peak is updated by the caller). */
function exitHit(exits, pos, price) {
  if (exits.stopLossPct && price <= pos.entryPx * (1 - exits.stopLossPct / 100)) return 'stop-loss';
  if (exits.takeProfitPct && price >= pos.entryPx * (1 + exits.takeProfitPct / 100)) return 'take-profit';
  if (exits.trailPct && pos.peak > pos.entryPx && price <= pos.peak * (1 - exits.trailPct / 100)) return 'trailing stop';
  return null;
}

const fmt = x => (x >= 1 ? x.toFixed(4) : x.toPrecision(4));

/* ---------------- backtest ---------------- */
/**
 * Replays the rule over recent 15-minute candles (about 5 days). Price triggers and pct_move use candles;
 * whale_convergence uses the pool's last ~300 trades, so its window is short. Costs 0.6% per round trip.
 */
export async function backtest(input) {
  const r = normalizeRule(input.id ? getRule(input.id) || input : input);
  const pool = await poolFor(r.token);
  const cs = await market.candles(pool.pool, r.token, { timeframe: 'minute', aggregate: 15, limit: 480 });
  if (cs.length < 10) throw httpError(422, 'Not enough price history for a backtest yet');
  let tradesList = null;
  if (r.trigger.type === 'whale_convergence') tradesList = await market.trades(pool.pool, r.token);
  const startT = tradesList ? Math.min(...tradesList.map(x => x.t)) / 1000 : 0;
  const bars = cs.filter(c => c.t >= startT - 900);

  const out = []; let pos = null, lastEntry = -Infinity, equity = 1, peakEq = 1, maxDD = 0;
  const curve = [];
  for (let i = 1; i < bars.length; i++) {
    const c = bars[i], tms = c.t * 1000;
    if (pos) {
      pos.peak = Math.max(pos.peak, c.h);
      // worst case inside the bar: test the low before the high
      let reason = null, px = null;
      if (r.exits.stopLossPct && c.l <= pos.entryPx * (1 - r.exits.stopLossPct / 100)) { reason = 'stop-loss'; px = pos.entryPx * (1 - r.exits.stopLossPct / 100); }
      else if (r.exits.trailPct && pos.peak > pos.entryPx && c.l <= pos.peak * (1 - r.exits.trailPct / 100)) { reason = 'trailing stop'; px = pos.peak * (1 - r.exits.trailPct / 100); }
      else if (r.exits.takeProfitPct && c.h >= pos.entryPx * (1 + r.exits.takeProfitPct / 100)) { reason = 'take-profit'; px = pos.entryPx * (1 + r.exits.takeProfitPct / 100); }
      if (reason) {
        const pct = (px / pos.entryPx - 1) * 100 - COST * 100;
        equity *= 1 + pct / 100; out.push({ in: pos.t, out: c.t, entry: pos.entryPx, exit: px, pct, reason }); pos = null;
      }
    } else if (tms - lastEntry >= r.limits.cooldownMin * 60000) {
      const t = r.trigger; let fire = false, px = c.c;
      if (t.type === 'price_below' && c.l <= t.value) { fire = true; px = Math.min(c.o, t.value); }
      if (t.type === 'price_above' && c.h >= t.value) { fire = true; px = Math.max(c.o, t.value); }
      if (t.type === 'pct_move') {
        const back = bars.slice(0, i + 1).find(b => b.t >= c.t - t.windowMin * 60);
        const ch = back ? (c.c / back.o - 1) * 100 : 0;
        fire = t.value >= 0 ? ch >= t.value : ch <= t.value;
      }
      if (t.type === 'whale_convergence') fire = whales(tradesList, tms + 900000, t).length >= t.minWallets;
      if (fire) { pos = { entryPx: px, peak: px, t: c.t }; lastEntry = tms; }
    }
    const mark = pos ? equity * (c.c / pos.entryPx) : equity;
    peakEq = Math.max(peakEq, mark); maxDD = Math.max(maxDD, (1 - mark / peakEq) * 100);
    curve.push([c.t, +mark.toFixed(5)]);
  }
  const wins = out.filter(x => x.pct > 0).length;
  const last = bars[bars.length - 1];
  return {
    pool: pool.pool, from: bars[0].t, to: last.t, bars: bars.length, trades: out.slice(-50),
    open: pos ? { entry: pos.entryPx, since: pos.t, pct: (last.c / pos.entryPx - 1) * 100 } : null,
    totalPct: (equity - 1) * 100, winRate: out.length ? wins / out.length * 100 : null, maxDrawdownPct: maxDD,
    holdPct: (last.c / bars[0].o - 1) * 100, curve: curve.filter((_, i) => i % 4 === 0 || i === curve.length - 1),
    note: r.trigger.type === 'whale_convergence' ? 'Whale signals only cover the last ~300 trades of the pool.' : 'Uses 15-minute candles; fills assume the trigger price and a 0.6% round-trip cost.',
  };
}

/* ---------------- engine ---------------- */
function lossToday(r) {
  const d = today();
  return -r.state.realized.filter(x => new Date(x.t).toISOString().slice(0, 10) === d).reduce((s, x) => s + Math.min(0, x.pnlEth), 0);
}
function botSpentToday() {
  const d = today();
  return db.orders.filter(o => o.by === 'bot' && o.side === 'buy' && o.status === 'filled' && new Date(o.createdAt).toISOString().slice(0, 10) === d).reduce((s, o) => s + o.amountEth, 0);
}

async function tick(r) {
  if (r.mode === 'draft' || r.state.paused) return;
  if (db.orders.some(o => o.ruleId === r.id && o.status === 'pending')) return; // wait for the user
  const ev = await evaluate(r);
  const pos = r.state.position;
  if (pos) {
    pos.peak = Math.max(pos.peak, ev.price);
    const reason = exitHit(r.exits, pos, ev.price);
    if (!reason) return;
    if (r.mode === 'paper') {
      const pct = (ev.price / pos.entryPx - 1) * 100 - COST * 100;
      r.state.realized.push({ t: Date.now(), pnlEth: pos.entryEth * pct / 100, pct, reason });
      r.state.position = null; log(r.id, `paper exit (${reason}) at $${fmt(ev.price)}: ${pct.toFixed(2)}%`);
    } else await liveOrder(r, 'sell', ev.price, reason);
  } else {
    if (Date.now() - r.state.lastEntry < r.limits.cooldownMin * 60000) return;
    if (lossToday(r) >= r.limits.dailyLossEth && r.limits.dailyLossEth > 0) { r.state.paused = true; log(r.id, 'paused: daily loss limit reached'); return; }
    if (!ev.fire) return;
    r.state.lastEntry = Date.now();
    if (r.mode === 'paper') {
      r.state.position = { qty: r.limits.amountEth / (ev.price / (await ethUsdSafe())), entryPx: ev.price, entryEth: r.limits.amountEth, peak: ev.price, t: Date.now() };
      log(r.id, `paper entry: ${ev.why}`);
    } else await liveOrder(r, 'buy', ev.price, ev.why);
  }
}

async function ethUsdSafe() { const p = await livePrice(ADDR.WETH).catch(() => null); return p?.priceUsd || 1; }

async function liveOrder(r, side, priceUsd, reason) {
  const pos = r.state.position;
  const amount = side === 'buy' ? r.limits.amountEth : pos.qty;
  const o = { id: id(), ruleId: r.id, ruleName: r.name, token: r.token, symbol: r.symbol, side, amount: String(amount), amountEth: side === 'buy' ? r.limits.amountEth : pos.entryEth, priceUsd, reason, createdAt: Date.now(), status: 'pending', by: 'user' };
  const bot = ENV.AUTO_EXECUTE ? botAccount() : null;
  if (bot) {
    const capOk = side === 'sell' || (o.amountEth <= ENV.MAX_TRADE_ETH && botSpentToday() + o.amountEth <= ENV.DAILY_MAX_ETH);
    if (!capOk) { log(r.id, `bot cap hit (max ${ENV.MAX_TRADE_ETH} ETH per trade, ${ENV.DAILY_MAX_ETH} ETH per day): queued for manual signing`); }
    else {
      o.by = 'bot';
      try {
        const built = await buildSwap({ token: r.token, side, amount: o.amount, slippageBps: 150, from: bot.account.address });
        const hashes = await botSend(built);
        o.status = 'filled'; o.txHash = hashes[hashes.length - 1]; o.settledAt = Date.now();
        applyFill(r, o, Number(built.quote.minOut));
        db.orders.unshift(o); log(r.id, `bot ${side} sent: ${o.txHash} (${reason})`); return;
      } catch (e) { o.status = 'failed'; o.error = String(e.shortMessage || e.message).slice(0, 200); db.orders.unshift(o); log(r.id, `bot ${side} failed: ${o.error}`); r.state.paused = true; return; }
    }
  }
  db.orders.unshift(o); db.orders = db.orders.slice(0, 500);
  log(r.id, `live ${side} queued for signing (${reason})`);
}

let running = false;
export async function runEngine() {
  if (running) return; running = true;
  try {
    for (const r of db.rules) {
      try { await tick(r); } catch (e) { log(r.id, 'check failed: ' + String(e.message).slice(0, 160)); }
    }
    save();
  } finally { running = false; }
}
export function startEngine() {
  setInterval(runEngine, Math.max(15, ENV.ENGINE_INTERVAL_SEC) * 1000).unref?.();
  setTimeout(runEngine, 3000);
}

/** Summary per rule for the UI: open position mark-to-market and realized PnL. */
export async function ruleStatus(r) {
  const realized = r.state.realized;
  const pnlEth = realized.reduce((s, x) => s + x.pnlEth, 0);
  let open = null;
  if (r.state.position) {
    const p = await currentPrice(r.token).catch(() => null);
    open = { ...r.state.position, markPx: p?.price ?? null, pct: p ? (p.price / r.state.position.entryPx - 1) * 100 : null };
  }
  return { ...r, stats: { trades: realized.length, wins: realized.filter(x => x.pnlEth > 0).length, pnlEth, open } };
}

