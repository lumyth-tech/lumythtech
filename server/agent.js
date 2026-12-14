// The desk's agent: Claude with a few tools over real Robinhood Chain data. It can look tokens up, pull a live
// snapshot, point the board at a token and draft automation rules. It cannot trade, and rules it writes are
// saved as drafts that the user has to switch to paper or live mode themselves.
//
// Credentials: the zero-argument client reads `ant auth login` or ANTHROPIC_API_KEY. Without either, a small
// keyword fallback answers so the desk still works.
import Anthropic from '@anthropic-ai/sdk';
import { ENV } from './env.js';
import * as market from './market.js';
import { livePrice, swapInfo } from './route.js';
import { createRule, listRules } from './rules.js';

let client = null, clientErr = null;
function getClient() {
  if (client || clientErr) return client;
  try { client = new Anthropic(); } catch (e) { clientErr = e; }
  return client;
}

const SYSTEM = `You are the agent inside Lumyth, a trading desk for tokens on Robinhood Chain (an Arbitrum Orbit L2, chain id 4663, gas in ETH).
You work with live data only through your tools: never invent prices, holders or wallets. When a user names a token, search for it, then call set_board so the desk shows it, then answer from a snapshot.
You cannot place trades. Swaps are signed by the user in their own wallet from the trade panel.
When the user wants an automation, call create_rule. It is saved as a DRAFT; tell them to backtest it and switch it to paper or live in the Automations tab. Pick sensible defaults (stop-loss, take-profit, a small size) and say what you chose.
Many tokens share names with fakes: prefer the result with the most liquidity, and say which contract you picked.
Be brief: 2-5 short sentences or a tight list. Reply in the user's language. This is not financial advice; do not tell people what to buy.`;

const obj = (properties, required = Object.keys(properties)) => ({ type: 'object', properties, required, additionalProperties: false });
const TOOLS = [
  { name: 'search_tokens', description: 'Search Robinhood Chain tokens by name, symbol or contract address. Returns up to 12 tokens with price, liquidity and 24h volume, most liquid first.', input_schema: obj({ query: { type: 'string' } }) },
  { name: 'get_token_snapshot', description: 'Live snapshot of one token: on-chain price, FDV, market cap, liquidity, volume, price change, holder count and distribution, the last hour of buy/sell flow and the largest recent traders.', input_schema: obj({ address: { type: 'string', description: 'Token contract address (0x...)' } }) },
  { name: 'set_board', description: 'Show this token on the user\'s desk (chart, holders, flow, trades, trade panel).', input_schema: obj({ address: { type: 'string' } }) },
  {
    name: 'create_rule', description: 'Save a DRAFT automation rule for a token. The trigger opens a position of amount_eth; exits close it. Use null for a field that does not apply.',
    input_schema: obj({
      address: { type: 'string' }, symbol: { type: 'string' }, name: { type: 'string', description: 'Short rule name' },
      trigger_type: { type: 'string', enum: ['price_below', 'price_above', 'pct_move', 'whale_convergence'] },
      trigger_value: { type: ['number', 'null'], description: 'USD price for price_below/price_above; percent for pct_move (negative = drop)' },
      window_min: { type: ['number', 'null'], description: 'Lookback minutes for pct_move and whale_convergence' },
      whale_min_usd: { type: ['number', 'null'], description: 'whale_convergence: minimum USD bought per wallet' },
      whale_min_wallets: { type: ['number', 'null'], description: 'whale_convergence: how many such wallets' },
      stop_loss_pct: { type: ['number', 'null'] }, take_profit_pct: { type: ['number', 'null'] }, trail_pct: { type: ['number', 'null'] },
      amount_eth: { type: 'number', description: 'ETH per entry, small by default (e.g. 0.005)' },
      cooldown_min: { type: ['number', 'null'] },
    }),
  },
  { name: 'list_rules', description: 'List the user\'s automation rules with mode and results so far.', input_schema: obj({}) },
].map(t => ({ ...t, strict: true }));

// light: the desk loads trades and top traders in their own panes, so its token call skips them and paints at once.
export async function snapshot(address, { light = false } = {}) {
  // light: the desk asks for the swap route and on-chain price on their own, so the token shows at once
  const [info, pools, lp, route] = await Promise.all([
    market.tokenInfo(address, { withHolders: !light }).catch(() => null), market.tokenPools(address).catch(() => []), light ? null : livePrice(address).catch(() => null), light ? null : swapInfo(address).catch(() => null),
  ]);
  const pool = pools[0] || null;
  let flow = null, top = [];
  if (pool && !light) {
    const tr = await market.trades(pool.pool, address).catch(() => []);
    const hour = tr.filter(x => x.t > Date.now() - 3600000);
    flow = { buys: hour.filter(x => x.side === 'buy').length, sells: hour.filter(x => x.side === 'sell').length, buyUsd: Math.round(sum(hour.filter(x => x.side === 'buy'))), sellUsd: Math.round(sum(hour.filter(x => x.side === 'sell'))) };
    const by = new Map();
    for (const x of tr) { const k = x.from; const c = by.get(k) || { wallet: k, buyUsd: 0, sellUsd: 0 }; c[x.side === 'buy' ? 'buyUsd' : 'sellUsd'] += x.usd || 0; by.set(k, c); }
    top = [...by.values()].sort((a, b) => (b.buyUsd + b.sellUsd) - (a.buyUsd + a.sellUsd)).slice(0, 5).map(c => ({ ...c, buyUsd: Math.round(c.buyUsd), sellUsd: Math.round(c.sellUsd) }));
  }
  if (info?.flow1h?.buyUsd != null) flow = { buys: info.flow1h.buys, sells: info.flow1h.sells, buyUsd: Math.round(info.flow1h.buyUsd), sellUsd: Math.round(info.flow1h.sellUsd) };
  const pnl = light ? null : await market.topTraders(address).catch(() => null);
  if (pnl?.length) top = pnl.filter(w => !w.isPool).slice(0, 5).map(w => ({ wallet: w.wallet, name: w.name, tags: w.tags, profitUsd: Math.round(w.profitUsd || 0), buyUsd: Math.round(w.buyUsd || 0), sellUsd: Math.round(w.sellUsd || 0) }));
  return {
    address, symbol: info?.symbol, name: info?.name, priceUsd: lp?.priceUsd ?? pool?.priceUsd ?? info?.priceUsd, priceSource: lp ? 'on-chain ' + lp.source.replace('-', ' ') : (info?.source === 'feed' ? 'live market data' : info?.source || 'geckoterminal'), dataSource: (info?.source === 'feed' ? 'live market data' : info?.source || 'geckoterminal'),
    fdvUsd: info?.fdvUsd ?? pool?.fdvUsd, mcapUsd: info?.mcapUsd ?? pool?.mcapUsd, liquidityUsd: pool?.liquidityUsd, volume24hUsd: pool?.volume?.h24,
    change: pool?.change, holders: info?.holders, mainPool: pool ? { address: pool.pool, name: pool.name, dex: pool.dex } : null,
    ...(light ? {} : { tradableInLumyth: !!route, swapRoute: route }), lastHourFlow: flow, largestRecentTraders: top,
    risk: info?.stat || null, walletTypes: info?.wallets || null, creator: info?.creator || null,
  };
}
const sum = a => a.reduce((s, x) => s + (x.usd || 0), 0);

async function runTool(name, input, out) {
  if (name === 'search_tokens') return market.searchTokens(input.query);
  if (name === 'get_token_snapshot') return snapshot(input.address);
  if (name === 'set_board') { out.board = input.address; return { ok: true }; }
  if (name === 'list_rules') return listRules().map(r => ({ id: r.id, name: r.name, symbol: r.symbol, mode: r.mode, trigger: r.trigger, exits: r.exits, trades: r.state.realized.length, open: !!r.state.position }));
  if (name === 'create_rule') {
    const r = createRule({
      token: input.address, symbol: input.symbol, name: input.name,
      trigger: { type: input.trigger_type, value: input.trigger_value, windowMin: input.window_min ?? undefined, minUsd: input.whale_min_usd ?? undefined, minWallets: input.whale_min_wallets ?? undefined },
      exits: { stopLossPct: input.stop_loss_pct, takeProfitPct: input.take_profit_pct, trailPct: input.trail_pct },
      limits: { amountEth: input.amount_eth, cooldownMin: input.cooldown_min ?? undefined },
    }, 'agent');
    out.rules.push(r.id);
    return { saved: true, id: r.id, mode: 'draft' };
  }
  throw new Error('unknown tool ' + name);
}

/**
 * One user turn. `history` is [{role:'user'|'assistant', content:string}] (text only, kept by the browser).
 * Returns { reply, board, rules, engine }.
 */
const MEMBER_TOOLS = TOOLS.filter(t => !['create_rule', 'list_rules'].includes(t.name));
const MEMBER_NOTE = '\n\nThis user is a member, not the desk owner: automation rules are not available to them. Do not offer to draft rules; help with research and explain that swaps are signed in their own wallet.';

// Only the owner is told how to fix it.
const offline = member => ({ engine: 'fallback', ...(member ? {} : { note: 'Claude did not accept the key on this server. Check ANTHROPIC_API_KEY in .env, then restart.' }) });

export async function chat(history, context = {}, { member = false } = {}) {
  const out = { board: null, rules: [] };
  const msgs = history.filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .slice(-12).map(m => ({ role: m.role, content: m.content.slice(0, 4000) }));
  if (!msgs.length || msgs[msgs.length - 1].role !== 'user') throw Object.assign(new Error('Last message must be from the user'), { status: 400 });
  while (msgs.length && msgs[0].role !== 'user') msgs.shift();
  if (context.token) msgs[msgs.length - 1] = { role: 'user', content: `[Desk is showing token ${context.token}${context.symbol ? ' (' + context.symbol + ')' : ''}]\n` + msgs[msgs.length - 1].content };

  const c = getClient();
  if (!c) return { ...(await keywordFallback(msgs[msgs.length - 1].content, out)), ...offline(member) };

  try {
    for (let step = 0; step < 8; step++) {
      const res = await c.messages.create({
        model: ENV.ANTHROPIC_MODEL, max_tokens: 4000, system: member ? SYSTEM + MEMBER_NOTE : SYSTEM, tools: member ? MEMBER_TOOLS : TOOLS, messages: msgs,
        output_config: { effort: 'low' },
      });
      if (res.stop_reason === 'refusal') return { reply: 'The agent declined this request.', ...out, engine: res.model };
      msgs.push({ role: 'assistant', content: res.content });
      const uses = res.content.filter(b => b.type === 'tool_use');
      if (res.stop_reason !== 'tool_use' || !uses.length) {
        const reply = res.content.filter(b => b.type === 'text').map(b => b.text).join('\n').trim();
        return { reply: reply || '(no answer)', ...out, engine: res.model };
      }
      const results = [];
      for (const u of uses) {
        try { results.push({ type: 'tool_result', tool_use_id: u.id, content: JSON.stringify(await runTool(u.name, u.input, out)).slice(0, 12000) }); }
        catch (e) { results.push({ type: 'tool_result', tool_use_id: u.id, content: 'Error: ' + e.message, is_error: true }); }
      }
      msgs.push({ role: 'user', content: results });
    }
    return { reply: 'I ran out of steps for this question. Try asking something narrower.', ...out, engine: ENV.ANTHROPIC_MODEL };
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError || /api key|auth|credential/i.test(e.message)) {
      clientErr = e; client = null; console.error('agent: Claude refused the key, so only token look-ups work. Check ANTHROPIC_API_KEY, then restart.', e.status || '');
      return { ...(await keywordFallback(msgs[msgs.length - 1].content, out)), ...offline(member) };
    }
    throw e;
  }
}

/* Without credentials: understand "search X" / a contract address / a symbol, and answer from a snapshot. */
async function keywordFallback(text, out) {
  const q = text.replace(/^\[Desk[^\]]*\]\n/, '').trim();
  const addr = q.match(/0x[a-fA-F0-9]{40}/)?.[0];
  let token = addr;
  if (!token) {
    const words = q.split(/[^A-Za-z0-9$]+/).filter(w => w.replace('$', '').length >= 2 && !STOP.has(w.toLowerCase()));
    const cand = words.find(w => w.startsWith('$'))?.slice(1) || words.find(w => w === w.toUpperCase() && /[A-Z]/.test(w)) || words[words.length - 1];
    if (cand) { const hits = await market.searchTokens(cand).catch(() => []); token = hits[0]?.address; }
  }
  if (!token) return { reply: 'I can only look tokens up right now. Type a symbol (e.g. "PONS") or a contract address.', ...out };
  out.board = token;
  const s = await snapshot(token);
  const f = s.lastHourFlow;
  return {
    reply: `${s.symbol || 'Token'} (${short(token)}): $${pfmt(s.priceUsd)} from ${s.priceSource}. FDV $${big(s.fdvUsd)}, liquidity $${big(s.liquidityUsd)}, 24h volume $${big(s.volume24hUsd)}` +
      (s.holders?.count ? `, ${s.holders.count.toLocaleString()} holders` : '') + '.' +
      (f ? ` Last hour: ${f.buys} buys ($${big(f.buyUsd)}) vs ${f.sells} sells ($${big(f.sellUsd)}).` : '') +
      (s.tradableInLumyth ? '' : ' It has no Pons curve or Uniswap pool that leads to ETH, so the trade panel cannot swap it yet.'),
    ...out,
  };
}
const STOP = new Set(['the', 'show', 'me', 'what', 'is', 'about', 'price', 'search', 'find', 'token', 'cari', 'lihat', 'harga', 'apa', 'itu', 'dong', 'tolong', 'how', 'are', 'doing', 'for', 'and', 'buy', 'sell', 'on', 'of', 'chart', 'analyze', 'analisa']);
const short = a => a.slice(0, 6) + '…' + a.slice(-4);
const pfmt = x => (x == null ? '?' : x >= 1 ? x.toFixed(4) : x.toPrecision(4));
const big = x => (x == null ? '?' : x >= 1e9 ? (x / 1e9).toFixed(2) + 'B' : x >= 1e6 ? (x / 1e6).toFixed(2) + 'M' : x >= 1e3 ? (x / 1e3).toFixed(1) + 'K' : Math.round(x).toString());
