/* Lumyth desk on live Robinhood Chain data: board, agent, automations and wallet-signed swaps. */
(function () {
  'use strict';
  var NS = 'http://www.w3.org/2000/svg';
  var C = { gain: '#5eead4', loss: '#fb7185', line: '#262036', line2: '#352d4a', t2: '#a8a1bb', t3: '#857e9d', acc: '#b794ff', t1: '#ece9f4' };
  var CHAIN_ID = 4663, CHAIN_HEX = '0x1237', EXPLORER = 'https://robinhoodchain.blockscout.com';
  var DEFAULT_TOKEN = '0x39dBED3a2bd333467115dE45665cC57F813C4571'; // PONS: deep Uniswap v3 liquidity
  var S = { token: null, info: null, pool: null, tf: ['minute', 5], candles: [], trades: [], seen: {}, live: null, account: null, chainOk: false, side: 'buy', status: null, history: [], rules: [], orders: [] };

  /* ---------- helpers ---------- */
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function svgEl(n, a) { var e = document.createElementNS(NS, n); for (var k in a) e.setAttribute(k, a[k]); return e; }
  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); }
  function short(a) { return a ? a.slice(0, 6) + '…' + a.slice(-4) : ''; }
  function px(x) { if (x == null || !isFinite(x)) return '—'; if (x >= 1000) return '$' + x.toLocaleString('en-US', { maximumFractionDigits: 2 }); if (x >= 1) return '$' + x.toFixed(4); if (x === 0) return '$0'; var d = Math.max(2, 3 - Math.floor(Math.log10(x))); return '$' + x.toFixed(Math.min(d, 12)); }
  function big(x) { if (x == null || !isFinite(x)) return '—'; var a = Math.abs(x); return (x < 0 ? '-' : '') + '$' + (a >= 1e9 ? (a / 1e9).toFixed(2) + 'B' : a >= 1e6 ? (a / 1e6).toFixed(2) + 'M' : a >= 1e3 ? (a / 1e3).toFixed(1) + 'K' : a.toFixed(a < 10 ? 2 : 0)); }
  function pct(x) { return x == null || !isFinite(x) ? '—' : (x >= 0 ? '+' : '') + x.toFixed(2) + '%'; }
  function amt(x) { x = Number(x); if (!isFinite(x)) return '—'; return x >= 1000 ? x.toLocaleString('en-US', { maximumFractionDigits: 2 }) : x >= 1 ? x.toFixed(4) : x.toPrecision(4); }
  function ago(t) { var s = Math.max(0, (Date.now() - t) / 1000); return s < 60 ? Math.floor(s) + 's' : s < 3600 ? Math.floor(s / 60) + 'm' : s < 86400 ? Math.floor(s / 3600) + 'h' : Math.floor(s / 86400) + 'd'; }
  function toast(msg, err) { var t = document.createElement('div'); t.className = 'toast' + (err ? ' err' : ''); t.textContent = msg; document.body.appendChild(t); requestAnimationFrame(function () { t.classList.add('on'); }); setTimeout(function () { t.classList.remove('on'); setTimeout(function () { t.remove(); }, 400); }, err ? 6000 : 3500); }
  function api(path, body, method) {
    return fetch('/api/' + path, body || method ? { method: method || 'POST', headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined } : undefined)
      .then(function (r) { if (r.status === 401) { location.replace('/signin?next=desk'); throw new Error('Login required'); } return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || r.statusText); return j; }); });
  }
  function qty(x) { x = Number(x); if (!isFinite(x)) return '—'; var a = Math.abs(x); return a >= 1e9 ? (x / 1e9).toFixed(2) + 'B' : a >= 1e6 ? (x / 1e6).toFixed(2) + 'M' : a >= 1e4 ? (x / 1e3).toFixed(1) + 'K' : amt(x); }
  function debounce(fn, ms) { var t; return function () { var a = arguments; clearTimeout(t); t = setTimeout(function () { fn.apply(null, a); }, ms); }; }

  /* ---------- chain status ---------- */
  function loadStatus() {
    return api('status').then(function (s) {
      S.status = s; setRole(s.role); var el = $('chainInfo'); el.className = 'a-chain mono ok';
      el.innerHTML = '<i></i>Robinhood Chain · #' + Number(s.chain.block).toLocaleString('en-US') + ' · ETH ' + px(s.ethUsd) ;
    }).catch(function () { var el = $('chainInfo'); el.className = 'a-chain mono bad'; el.innerHTML = '<i></i>RPC unreachable'; });
  }

  /* ---------- owner or member ---------- */
  // Members get market data, the agent and swaps from their own wallet; automations, orders and sign-ups are the owner's.
  function setRole(role) {
    if (S.role === role) return; S.role = role;
    var owner = role === 'owner';
    document.body.classList.toggle('is-member', !owner);
    if (!owner) {
      var t = document.querySelector('.a-tabs [data-tab="agent"]'); if (t && !t.classList.contains('on')) t.click();
      document.querySelectorAll('.chip[data-ask^="Make a rule"]').forEach(function (c) { c.remove(); });
    } else loadRules();
  }

  /* ---------- token ---------- */
  function loadToken(addr) {
    if (!addr) return;
    var before = S.info && S.token !== addr ? S.token : null;
    S.token = addr; S.candles = []; S.candleNote = null; S.info = null; S.pool = null; S.holders = null; S.holdNote = null; renderHolders(); S.trades = []; S.seen = {}; S.live = null; S.tradesState = 'loading'; S.pnl = null; S.route = undefined;
    $('kols').innerHTML = ''; $('kolSum').textContent = '';
    renderPrice(); renderTrades();
    try { localStorage.setItem('amx-token', addr); } catch (e) {}
    history.replaceState(null, '', '?token=' + addr);
    $('pSym').textContent = '…'; $('pxBig').firstChild.nodeValue = '…'; $('pxCh').textContent = ''; $('pxSrc').textContent = ''; $('stats').innerHTML = '';
    return api('token/' + addr).then(function (t) {
      if (S.token !== addr) return;
      S.info = t; S.pool = t.mainPool ? t.mainPool.address : null;
      var sym = t.symbol || '?';
      $('tokHead').innerHTML = '<span class="sym">' + esc(sym) + ' <span style="color:var(--t3);font-weight:400">' + esc(t.name || '') + '</span></span><span class="addr mono"><a href="' + EXPLORER + '/token/' + esc(addr) + '" target="_blank" rel="noopener">' + esc(short(addr)) + ' ↗</a></span>';
      $('pSym').textContent = sym; $('rfTok').textContent = sym; document.title = sym + ' · Lumyth';
      $('pxSrc').textContent = t.priceSource && t.priceSource !== 'feed' ? t.priceSource : '';
      renderStats(); renderHolders(); setPrice(t.priceUsd);
      updateExec(); refreshQuote(); refreshBalance(); loadRoute();
      wsTrack(addr, sym);
      return Promise.all([loadCandles(), loadTrades(), loadSide(), loadTraders()]);
    }).catch(function (e) {
      toast(/not a token/.test(e.message) ? e.message : 'Could not load token: ' + e.message, true);
      if (S.token === addr && before && /not a token/.test(e.message)) return loadToken(before); // stay on the token that was open
    });
  }

  // Which pools a swap would use, and the price read from them. Looked up after the token shows, so it never waits for this.
  function loadRoute() {
    var addr = S.token; clearTimeout(S.routeRetry);
    return api('route?token=' + addr).then(function (r) {
      if (S.token !== addr) return;
      S.route = r.route; if (r.price) { $('pxSrc').textContent = 'on-chain ' + r.price.source.replace('-', ' '); setPrice(r.price.priceUsd); }
      renderStats(); updateExec(); refreshQuote();
      if (!r.route) S.routeRetry = setTimeout(loadRoute, 30000); // its pool may open any minute
    }).catch(function () { if (S.token === addr) S.routeRetry = setTimeout(loadRoute, 8000); });
  }
  function setPrice(p) {
    if (p == null) return; S.live = p;
    var cell = document.querySelector('#stats b'); if (cell) cell.textContent = px(p);
    var big0 = $('pxBig'); big0.firstChild.nodeValue = px(p);
    var ch = S.info && S.info.change ? S.info.change.h24 : null, sm = $('pxCh');
    sm.textContent = ch == null ? '' : pct(ch) + ' 24h'; sm.className = ch < 0 ? 'dn' : '';
    var last = S.candles[S.candles.length - 1];
    if (last) { last.c = p; last.h = Math.max(last.h, p); last.l = Math.min(last.l, p); renderPrice(); }
  }

  function venue(v) { return v === 'pons' ? 'Pons curve' : 'Uniswap ' + v; }
  function renderStats() {
    var t = S.info || {}, c = t.change || {};
    var cells = [['Price', px(S.live == null ? t.priceUsd : S.live)], ['FDV', big(t.fdvUsd)], ['Market cap', big(t.mcapUsd)], ['Liquidity', big(t.liquidityUsd)], ['Volume 24h', big(t.volume24hUsd)],
      ['Change 1h', pct(c.h1), c.h1], ['Change 6h', pct(c.h6), c.h6], ['Change 24h', pct(c.h24), c.h24]];
    var html = cells.map(function (x) { return '<div><span>' + x[0] + '</span><b class="' + (x[2] == null ? '' : x[2] >= 0 ? 'up' : 'dn') + '">' + x[1] + '</b></div>'; }).join('');
    html += '<div class="wide"><span>Main pool</span><b style="font-size:11px">' + (t.mainPool ? '<a href="' + EXPLORER + '/address/' + esc(t.mainPool.address) + '" target="_blank" rel="noopener">' + esc(t.mainPool.name) + '</a> · ' + esc(String(t.mainPool.dex || '').replace(/-robinhood$/, '').replace(/[-_]/g, ' ')) : '—') + '</b></div>';
    var rt = S.route;
    html += '<div class="wide"><span>Swap in Lumyth</span><b style="font-size:11px" class="' + (rt ? 'up' : rt === null ? 'dn' : '') + '">' + (rt ? venue(rt.version) + ' route ready' : rt === null ? 'No route to ETH found' : 'Finding a route…') + '</b></div>';
    $('stats').innerHTML = html;
  }

  // Holders come from the feed only. The count arrives with the token; the spread loads on its own, so it never holds the board up.
  function loadHolders() {
    if (!S.token || !paneOn('holders')) return Promise.resolve();
    var addr = S.token; clearTimeout(S.holdRetry);
    return api('holders?token=' + addr).then(function (h) {
      if (S.token !== addr) return;
      S.holders = h; S.holdNote = h.enabled ? 'There is no holder list for this token yet.' : 'Holder data is not set up on this server.'; renderHolders();
    }).catch(function (e) {
      if (S.token !== addr) return;
      if (!S.holders) { S.holdNote = /busy|rate/i.test(e.message) ? 'Holder data is busy, retrying…' : 'Could not load holders: ' + e.message; renderHolders(); }
      S.holdRetry = setTimeout(loadHolders, /busy|rate/i.test(e.message) ? 15000 : 60000);
    });
  }
  function renderHolders() {
    var h = S.holders, first = S.info && S.info.holders, count = h && h.count || first && first.count;
    $('hCount').textContent = count ? Number(count).toLocaleString('en-US') : '—';
    var d = h && h.distribution, el = $('hDist');
    if (!d) { el.innerHTML = '<div class="warn">' + esc(S.holdNote || 'Loading holders…') + '</div>'; return; }
    var rows = [['Top 10', d.top_10], ['11 – 30', d['11_30']], ['31 – 50', d['31_50']], ['Rest', d.rest]];
    el.innerHTML = rows.map(function (r) { var v = Math.max(0, Math.min(100, Number(r[1]) || 0)); return '<div class="row"><span>' + r[0] + '</span><div class="bar"><i style="width:' + v + '%"></i></div><em>' + v.toFixed(1) + '%</em></div>'; }).join('') +
      '<div class="warn">Share of supply per holder rank (top 100 holders). Top holders often include pools, bridges and the deployer.</div>';
  }

  /* ---------- candles ---------- */
  function loadCandles() {
    if (!S.token) { renderPrice(); return Promise.resolve(); }
    var addr = S.token;
    return api('candles?' + (S.pool ? 'pool=' + S.pool + '&' : '') + 'token=' + S.token + '&tf=' + S.tf[0] + '&agg=' + S.tf[1] + '&limit=120').then(function (cs) {
      if (S.token !== addr) return;
      S.candles = cs; if (S.live && cs.length) { var l = cs[cs.length - 1]; l.c = S.live; l.h = Math.max(l.h, S.live); l.l = Math.min(l.l, S.live); }
      S.candleNote = cs.length ? null : 'No price history for this token yet';
      renderPrice();
    }).catch(function (e) {
      if (S.token !== addr) return;
      // A busy data source should not leave a blank chart or a pile of error toasts: say so and try again soon.
      S.candleNote = /busy|rate/i.test(e.message) ? 'Price history is busy, retrying…' : 'No price history: ' + e.message;
      renderPrice(); clearTimeout(S.candleRetry); S.candleRetry = setTimeout(loadCandles, 15000);
    });
  }

  var geo = null;
  function renderPrice() {
    var svg = $('chPrice'), r = svg.getBoundingClientRect(), W = Math.max(60, r.width), H = Math.max(60, r.height), vh = 0.2, end = S.candles[S.candles.length - 1], pad = Math.max(62, end ? px(end.h).length * 5.5 + 18 : 0);
    clear(svg); svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    var cs = S.candles; if (!cs.length) { var t = svgEl('text', { x: W / 2, y: H / 2, fill: C.t3, 'text-anchor': 'middle', 'font-size': 11 }); t.textContent = S.candleNote || 'Loading chart…'; svg.appendChild(t); geo = null; return; }
    var hi = -Infinity, lo = Infinity, vmax = 0;
    cs.forEach(function (k) { hi = Math.max(hi, k.h); lo = Math.min(lo, k.l); vmax = Math.max(vmax, k.v || 0); });
    if (hi === lo) { hi *= 1.01; lo *= 0.99; }
    var ph = H * (1 - vh) - 14, y = function (v) { return 6 + (hi - v) / (hi - lo) * ph; }, cw = (W - pad) / Math.max(cs.length, 60), x0 = (W - pad) - cs.length * cw; // a young token's few candles keep a normal width, right-aligned
    var lastY = y(cs[cs.length - 1].c);
    for (var g = 0; g < 5; g++) {
      var v = lo + (hi - lo) * (g + 0.5) / 5, yy = y(v);
      svg.appendChild(svgEl('line', { x1: 0, x2: W - pad + 4, y1: yy, y2: yy, stroke: C.line, 'stroke-dasharray': '2 4' }));
      if (Math.abs(yy - lastY) < 13) continue; // the live price label sits here
      var tx = svgEl('text', { x: W - pad + 8, y: yy + 3, fill: C.t3, 'font-size': 9, 'font-family': 'Geist Mono, monospace' }); tx.textContent = px(v); svg.appendChild(tx);
    }
    cs.forEach(function (k, i) {
      var up = k.c >= k.o, col = up ? C.gain : C.loss, x = x0 + i * cw + cw / 2;
      svg.appendChild(svgEl('line', { x1: x, x2: x, y1: y(k.h), y2: y(k.l), stroke: col, 'stroke-width': 1 }));
      svg.appendChild(svgEl('rect', { x: x - cw * 0.34, y: y(Math.max(k.o, k.c)), width: Math.max(1, cw * 0.68), height: Math.max(1, Math.abs(y(k.o) - y(k.c))), fill: col, opacity: up ? 0.95 : 0.8 }));
      if (vmax) { var vhgt = (k.v || 0) / vmax * (H * vh); svg.appendChild(svgEl('rect', { x: x - cw * 0.34, y: H - vhgt, width: Math.max(1, cw * 0.68), height: vhgt, fill: col, opacity: 0.25 })); }
    });
    var last = cs[cs.length - 1], ly = y(last.c), lc = last.c >= last.o ? C.gain : C.loss;
    svg.appendChild(svgEl('line', { x1: 0, x2: W - pad + 4, y1: ly, y2: ly, stroke: lc, 'stroke-dasharray': '1 3', opacity: 0.7 }));
    svg.appendChild(svgEl('rect', { x: W - pad + 4, y: ly - 7, width: pad - 6, height: 14, rx: 2, fill: lc }));
    var lt = svgEl('text', { x: W - pad + 8, y: ly + 3, fill: '#0b0912', 'font-size': 9, 'font-weight': 600, 'font-family': 'Geist Mono, monospace' }); lt.textContent = px(last.c); svg.appendChild(lt);
    var cross = svgEl('line', { x1: 0, x2: 0, y1: 0, y2: H, stroke: C.t3, 'stroke-dasharray': '2 3', opacity: 0 }); svg.appendChild(cross);
    geo = { cw: cw, x0: x0, cross: cross, W: W };
  }
  (function hover() {
    var wrap = document.querySelector('.chwrap'), tip = $('tip');
    wrap.addEventListener('mousemove', function (e) {
      if (!geo || !S.candles.length) return;
      var r = wrap.getBoundingClientRect(), x = e.clientX - r.left, i = Math.floor((x - geo.x0) / geo.cw);
      if (i < 0 || i >= S.candles.length) { tip.style.display = 'none'; geo.cross.setAttribute('opacity', 0); return; }
      var k = S.candles[i], cx = geo.x0 + i * geo.cw + geo.cw / 2;
      geo.cross.setAttribute('x1', cx); geo.cross.setAttribute('x2', cx); geo.cross.setAttribute('opacity', 0.8);
      tip.innerHTML = new Date(k.t * 1000).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) + '<br>O ' + px(k.o) + ' H ' + px(k.h) + '<br>L ' + px(k.l) + ' C ' + px(k.c) + '<br>Vol ' + big(k.v);
      tip.style.display = 'block'; tip.style.left = Math.min(x + 12, r.width - tip.offsetWidth - 4) + 'px'; tip.style.top = '6px';
    });
    wrap.addEventListener('mouseleave', function () { tip.style.display = 'none'; if (geo) geo.cross.setAttribute('opacity', 0); });
  })();

  /* ---------- trades: flow, whales, tape ---------- */
  function loadTrades() {
    var addr = S.token; if (!addr) { renderTrades(); return Promise.resolve(); }
    return api('trades?' + (S.pool ? 'pool=' + S.pool + '&' : '') + 'token=' + addr).then(function (tr) {
      if (S.token !== addr) return;
      S.trades = tr; S.tradesState = 'ok'; renderTrades();
    }).catch(function (e) { if (S.token !== addr) return; if (!S.trades.length) { S.tradesState = /busy|rate/i.test(e.message) ? 'Trade tape is busy, retrying…' : e.message; renderTrades(); clearTimeout(S.tradeRetry); S.tradeRetry = setTimeout(loadTrades, 12000); } });
  }
  function renderTrades() {
    var tr = S.trades, emptyNote = '<div class="empty-note">' + (S.tradesState === 'loading' ? 'Loading trades…' : S.tradesState && S.tradesState !== 'ok' ? esc(S.tradesState) : 'No recent trades.') + '</div>';
    // flow: 5-minute buckets over the window the trades cover (up to 2h)
    var svg = $('chFlow'), r = svg.getBoundingClientRect(), W = Math.max(60, r.width), H = Math.max(40, r.height); clear(svg); svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    var now = Date.now(), N = 24, B = 300000, buckets = []; for (var i = 0; i < N; i++) buckets.push([0, 0]);
    var hb = 0, hs = 0;
    tr.forEach(function (x) { var k = N - 1 - Math.floor((now - x.t) / B); if (k < 0 || k >= N) return; buckets[k][x.side === 'buy' ? 0 : 1] += x.usd || 0; if (now - x.t < 3600000) { if (x.side === 'buy') hb += x.usd || 0; else hs += x.usd || 0; } });
    var m = 1; buckets.forEach(function (b) { m = Math.max(m, b[0], b[1]); });
    var mid = H * 0.52, bw = W / N;
    svg.appendChild(svgEl('line', { x1: 0, x2: W, y1: mid, y2: mid, stroke: C.line2 }));
    buckets.forEach(function (b, i) {
      var x = i * bw + bw * 0.18, w = bw * 0.64, h1 = b[0] / m * (mid - 12), h2 = b[1] / m * (H - mid - 12);
      svg.appendChild(svgEl('rect', { x: x, y: mid - h1, width: w, height: h1, fill: C.gain, opacity: 0.85 }));
      svg.appendChild(svgEl('rect', { x: x, y: mid, width: w, height: h2, fill: C.loss, opacity: 0.8 }));
    });
    var t1 = svgEl('text', { x: 0, y: 9, fill: C.gain, 'font-size': 8, 'font-family': 'Geist Mono, monospace' }); t1.textContent = 'BUYS'; svg.appendChild(t1);
    var t2 = svgEl('text', { x: 0, y: H - 2, fill: C.loss, 'font-size': 8, 'font-family': 'Geist Mono, monospace' }); t2.textContent = 'SELLS · 2h'; svg.appendChild(t2);
    var net = hb - hs;
    $('flowBig').innerHTML = (tr.length ? big(net) : '—') + '<small class="' + (net < 0 ? 'dn' : '') + '">' + (tr.length ? 'net 1h · ' + big(hb) + ' in / ' + big(hs) + ' out' : 'no trades loaded') + '</small>';

    // biggest traders: profit ranking when available, otherwise from the trades loaded
    if (S.pnl && S.pnl.length) { renderPnl(); } else { $('wSrc').textContent = 'last 300 trades';
    var by = {};
    tr.forEach(function (x) { var c = by[x.from] || (by[x.from] = { w: x.from, b: 0, s: 0, n: 0 }); if (x.side === 'buy') c.b += x.usd || 0; else c.s += x.usd || 0; c.n++; });
    var list = Object.keys(by).map(function (k) { return by[k]; }).sort(function (a, b) { return (b.b + b.s) - (a.b + a.s); }).slice(0, 25);
    $('whales').innerHTML = list.length ? '<div class="tr h"><span>Wallet</span><span>Bought</span><span>Sold</span></div>' + list.map(function (c) {
      return '<div class="tr"><a href="' + EXPLORER + '/address/' + esc(c.w) + '" target="_blank" rel="noopener">' + esc(short(c.w)) + ' <span style="color:var(--t3)">×' + c.n + '</span></a><span class="b">' + big(c.b) + '</span><span class="s">' + big(c.s) + '</span></div>';
    }).join('') : emptyNote;
    }

    // tape
    var tape = tr.slice(-60).reverse(), first = !Object.keys(S.seen).length;
    $('tape').innerHTML = tape.length ? tape.map(function (x) {
      var isNew = !first && !S.seen[x.tx + x.side + x.usd]; S.seen[x.tx + x.side + x.usd] = 1;
      return '<div class="tr' + (isNew ? ' new' : '') + '"><span style="color:var(--t3)">' + ago(x.t) + '</span><span class="' + (x.side === 'buy' ? 'b' : 's') + '">' + x.side.toUpperCase() + '</span><a href="' + EXPLORER + '/tx/' + esc(x.tx) + '" target="_blank" rel="noopener">' + esc(short(x.from)) + '</a><span>' + big(x.usd) + '</span></div>';
    }).join('') : emptyNote;
  }

  function loadTraders() {
    if (S.status && S.status.data && S.status.data.main !== 'feed') return Promise.resolve(); // top traders need the market API
    var addr = S.token;
    return api('traders?token=' + addr).then(function (l) {
      if (S.token !== addr) return;
      S.pnl = l; renderPnl();
    }).catch(function () { if (S.token === addr) S.pnl = null; });
  }
  function renderPnl() {
    var list = (S.pnl || []).filter(function (w) { return !w.isPool; }).slice(0, 25);
    $('wSrc').textContent = 'by profit';
    $('whales').innerHTML = '<div class="tr h"><span>Wallet</span><span>PnL</span><span>Bought / sold</span></div>' + list.map(function (w) {
      var label = w.name ? esc(String(w.name).slice(0, 14)) : esc(short(w.wallet));
      var tag = w.tags && w.tags.length ? ' <span style="color:var(--t3)">' + esc(String(w.tags[0]).replace(/_/g, ' ')) + '</span>' : '';
      return '<div class="tr"><a href="' + EXPLORER + '/address/' + esc(w.wallet) + '" target="_blank" rel="noopener" title="' + esc(w.wallet) + '">' + label + tag + '</a><span class="' + ((w.profitUsd || 0) >= 0 ? 'b' : 's') + '">' + big(w.profitUsd) + '</span><span>' + big(w.buyUsd) + ' / ' + big(w.sellUsd) + '</span></div>';
    }).join('');
  }


  /** True when the open workspace shows this pane: hidden panes do not load data. */
  function paneOn(name) { var el = document.querySelector('[data-pane="' + name + '"]'); return !!el && !el.hidden; }

  /* ---------- KOL activity (wallet tags) ---------- */
  function loadKols() {
    if (!S.token || !paneOn('kol')) return Promise.resolve();
    var addr = S.token;
    return api('kols?token=' + addr).then(function (k) {
      if (S.token !== addr) return;
      if (!k.enabled) { $('kolSum').textContent = ''; $('kols').innerHTML = '<div class="empty-note">KOL data is not set up on this server.</div>'; return; }
      $('kolSum').innerHTML = '<b>' + k.list.length + '</b> known traders among the top ' + k.scanned + (k.renowned != null ? ' · <b>' + k.renowned + '</b> renowned' : '') + (k.smart != null ? ' · <b>' + k.smart + '</b> smart-money wallets hold it' : '');
      $('kols').innerHTML = k.list.length ? '<div class="tr h"><span>Trader</span><span>PnL</span><span>Bought / sold</span></div>' + k.list.slice(0, 40).map(function (w) {
        var label = w.handle ? '@' + esc(String(w.handle).slice(0, 16)) : w.name ? esc(String(w.name).slice(0, 16)) : esc(short(w.wallet));
        var link = w.handle ? 'https://x.com/' + encodeURIComponent(w.handle) : EXPLORER + '/address/' + w.wallet;
        var tag = w.kol ? '<span class="tag">KOL</span>' : w.tags[0] ? '<span class="tag">' + esc(String(w.tags[0]).replace(/_/g, ' ')) + '</span>' : '';
        return '<div class="tr"><span><a href="' + esc(link) + '" target="_blank" rel="noopener" title="' + esc(w.wallet) + '">' + label + '</a>' + tag + (w.lastActive ? ' <span style="color:var(--t3)">' + ago(w.lastActive * 1000) + '</span>' : '') + '</span><span class="' + ((w.profitUsd || 0) >= 0 ? 'b' : 's') + '">' + big(w.profitUsd) + '</span><span>' + big(w.buyUsd) + ' / ' + big(w.sellUsd) + '</span></div>';
      }).join('') : '<div class="empty-note">No KOL or renowned wallets among this token\'s top traders right now.</div>';
    }).catch(function (e) {
      if (S.token !== addr) return;
      $('kols').innerHTML = '<div class="empty-note">' + esc(/rate limit/i.test(e.message) ? 'KOL data is busy. Retrying shortly…' : e.message) + '</div>';
      if (/rate limit/i.test(e.message)) setTimeout(function () { if (S.token === addr) loadKols(); }, 30000);
    });
  }

  function loadSide() { return Promise.all([loadHolders(), loadKols()]); }

  /* ---------- workspaces: tabs with their own token and panes, saved to the account ---------- */
  var PANES = [['price', 'Price chart'], ['market', 'Market'], ['holders', 'Holders'], ['flow', 'Buy / sell flow'], ['traders', 'Biggest traders'], ['kol', 'KOL activity'], ['trades', 'Recent trades']];
  var WS = { items: [], cur: null };
  function wsCur() { return WS.items.filter(function (w) { return w.id === WS.cur; })[0] || WS.items[0]; }
  function wsId() { return 'w' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  var wsSave = debounce(function () { api('workspaces', { items: WS.items }, 'PUT').catch(function (e) { toast('Could not save workspaces: ' + e.message, true); }); }, 700);
  function wsRender() {
    var cur = wsCur();
    $('wsTabs').innerHTML = WS.items.map(function (w) {
      return '<div class="ws-tab' + (cur && w.id === cur.id ? ' on' : '') + '" data-id="' + esc(w.id) + '" role="button" tabindex="0" title="Double-click to rename"><span>' + esc(w.name) + '</span>' + (w.symbol ? '<small>' + esc(w.symbol) + '</small>' : '') + (WS.items.length > 1 ? '<button class="x" data-close="' + esc(w.id) + '" aria-label="Close workspace">×</button>' : '') + '</div>';
    }).join('');
    var on = cur ? cur.panes : PANES.map(function (p) { return p[0]; });
    $('wsMenu').innerHTML = PANES.map(function (p) { return '<label><input type="checkbox" data-p="' + p[0] + '"' + (on.indexOf(p[0]) >= 0 ? ' checked' : '') + '>' + p[1] + '</label>'; }).join('') +
      '<div class="ws-note">Each workspace keeps its own token and panes, saved to your account.</div>';
    document.querySelectorAll('#board [data-pane]').forEach(function (el) { el.hidden = on.indexOf(el.dataset.pane) < 0; });
  }
  function wsOpen(id) {
    WS.cur = id; try { localStorage.setItem('lumyth-ws', id); } catch (e) {}
    var w = wsCur(); wsRender();
    if (w && w.token && (!S.token || w.token.toLowerCase() !== S.token.toLowerCase())) loadToken(w.token);
    else { renderPrice(); renderTrades(); loadSide(); }
  }
  function wsTrack(addr, sym) { // the open workspace follows whatever token the board shows
    var w = wsCur(); if (!w) return;
    if (w.token === addr && w.symbol === sym) return;
    w.token = addr; w.symbol = sym; wsRender(); wsSave();
  }
  $('wsAdd').addEventListener('click', function () {
    var n = WS.items.length + 1, base = wsCur();
    WS.items.push({ id: wsId(), name: 'Workspace ' + n, token: S.token, symbol: S.info && S.info.symbol, panes: base ? base.panes.slice() : PANES.map(function (p) { return p[0]; }) });
    wsSave(); wsOpen(WS.items[WS.items.length - 1].id);
    toast('New workspace: search a token to load it here');
    q.focus();
  });
  $('wsTabs').addEventListener('click', function (e) {
    var c = e.target.closest('[data-close]');
    if (c) {
      e.stopPropagation(); var w = WS.items.filter(function (x) { return x.id === c.dataset.close; })[0];
      if (!w || !confirm('Close workspace "' + w.name + '"?')) return;
      WS.items = WS.items.filter(function (x) { return x !== w; }); wsSave();
      if (WS.cur === w.id) wsOpen(WS.items[0].id); else wsRender();
      return;
    }
    var t = e.target.closest('.ws-tab'); if (t && t.dataset.id !== WS.cur) wsOpen(t.dataset.id);
  });
  $('wsTabs').addEventListener('dblclick', function (e) {
    var t = e.target.closest('.ws-tab'); if (!t) return;
    var w = WS.items.filter(function (x) { return x.id === t.dataset.id; })[0]; if (!w) return;
    var name = prompt('Workspace name', w.name); if (name == null) return;
    w.name = name.trim().slice(0, 40) || w.name; wsRender(); wsSave();
  });
  $('wsTabs').addEventListener('keydown', function (e) { var t = e.target.closest('.ws-tab'); if (t && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); wsOpen(t.dataset.id); } });
  $('wsPanesBtn').addEventListener('click', function (e) { e.stopPropagation(); var m = $('wsMenu'), on = m.classList.toggle('on'); this.setAttribute('aria-expanded', on); });
  $('wsMenu').addEventListener('change', function (e) {
    var w = wsCur(); if (!w) return;
    w.panes = PANES.map(function (p) { return p[0]; }).filter(function (p) { var i = document.querySelector('#wsMenu [data-p="' + p + '"]'); return i && i.checked; });
    wsRender(); wsSave(); renderPrice(); renderTrades(); loadSide();
  });
  document.addEventListener('click', function (e) { if (!e.target.closest('.ws-panes')) { $('wsMenu').classList.remove('on'); $('wsPanesBtn').setAttribute('aria-expanded', 'false'); } });
  function wsLoad(start) {
    return api('workspaces').catch(function () { return []; }).then(function (items) {
      WS.items = items || [];
      if (!WS.items.length) { WS.items = [{ id: wsId(), name: 'Main', token: start, symbol: null, panes: PANES.map(function (p) { return p[0]; }) }]; wsSave(); }
      var saved = null; try { saved = localStorage.getItem('lumyth-ws'); } catch (e) {}
      var fromUrl = new URLSearchParams(location.search).get('token');
      WS.cur = WS.items.some(function (w) { return w.id === saved; }) ? saved : WS.items[0].id;
      var w = wsCur(); wsRender();
      // a ?token= link opens in the current workspace; otherwise the workspace's own token
      return /^0x[a-fA-F0-9]{40}$/.test(fromUrl || '') ? fromUrl : (w.token || start);
    });
  }

  /* ---------- search ---------- */
  var results = $('results'), q = $('q'), hl = -1, found = [];
  function showResults(list, note) {
    found = list; hl = -1;
    results.innerHTML = list.length ? list.map(function (t, i) {
      return '<button data-i="' + i + '"><span><b>' + esc(t.symbol) + '</b> <span style="color:var(--t2)">' + esc(t.name || '') + '</span><br><small>' + esc(short(t.address)) + (t.dex ? ' · ' + esc(t.dex) : '') + '</small></span><span class="r">' + px(t.priceUsd) + '<br><small>liq ' + big(t.liquidityUsd) + '</small></span></button>';
    }).join('') : '<div class="empty">' + esc(note || 'No tokens found on Robinhood Chain.') + '</div>';
    results.classList.add('on');
  }
  var doSearch = debounce(function (v) {
    v = v.trim(); if (!v) { results.classList.remove('on'); return; }
    if (/^0x[a-fA-F0-9]{40}$/.test(v)) { showResults([{ symbol: 'Open contract', name: '', address: v, dex: 'paste', priceUsd: null, liquidityUsd: null }]); return; }
    api('search?q=' + encodeURIComponent(v)).then(function (l) { if (q.value.trim() === v) showResults(l); }).catch(function (e) { showResults([], e.message); });
  }, 280);
  q.addEventListener('input', function () { doSearch(q.value); });
  q.addEventListener('keydown', function (e) {
    var bs = results.querySelectorAll('button');
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); hl = Math.max(0, Math.min(bs.length - 1, hl + (e.key === 'ArrowDown' ? 1 : -1))); bs.forEach(function (b, i) { b.classList.toggle('hl', i === hl); }); }
    if (e.key === 'Enter' && found.length) pick(found[Math.max(0, hl)]);
    if (e.key === 'Escape') results.classList.remove('on');
  });
  results.addEventListener('click', function (e) { var b = e.target.closest('button'); if (b) pick(found[+b.dataset.i]); });
  document.addEventListener('click', function (e) { if (!e.target.closest('.a-search')) results.classList.remove('on'); });
  function pick(t) { results.classList.remove('on'); q.value = ''; q.blur(); loadToken(t.address); }

  /* ---------- timeframe ---------- */
  $('tfs').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    [].forEach.call(this.children, function (c) { c.classList.toggle('on', c === b); });
    var p = b.dataset.tf.split(':'); S.tf = [p[0], +p[1]]; S.candles = []; renderPrice(); loadCandles();
  });

  /* ---------- tabs ---------- */
  $('tabs').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    document.querySelectorAll('.a-tabs button').forEach(function (x) { x.classList.toggle('on', x === b); });
    document.querySelectorAll('.tab').forEach(function (x) { x.classList.toggle('on', x.dataset.tab === b.dataset.tab); });
    if (b.dataset.tab !== 'agent') loadRules();
  });

  /* ---------- agent ---------- */
  var chat = $('chat');
  function say(cls, html) { var m = document.createElement('div'); m.className = 'msg ' + cls; m.innerHTML = html; chat.appendChild(m); chat.scrollTop = chat.scrollHeight; return m; }
  function ask(text) {
    text = text.trim(); if (!text) return;
    say('me', esc(text)); S.history.push({ role: 'user', content: text });
    var th = say('ai', '<span class="thinking"><i></i><i></i><i></i>&nbsp;Reading the chain…</span>');
    api('agent', { messages: S.history, context: { token: S.token, symbol: S.info && S.info.symbol } }).then(function (r) {
      S.history.push({ role: 'assistant', content: r.reply });
      th.innerHTML = esc(r.reply) + (r.rules && r.rules.length ? '<div class="chips"><button class="chip w" data-goto="auto">Open draft rule' + (r.rules.length > 1 ? 's' : '') + '</button></div>' : '');
      $('engineNote').textContent = r.engine === 'fallback' ? (r.note || 'The AI agent is offline right now. Token look-ups still work.') : 'Agent: ' + r.engine;
      if (r.board && r.board.toLowerCase() !== String(S.token).toLowerCase()) loadToken(r.board);
      if (r.rules && r.rules.length) { loadRules(); toast('Draft rule saved. Backtest it in Automations.'); }
      chat.scrollTop = chat.scrollHeight;
    }).catch(function (e) { th.className = 'msg ai err'; th.textContent = 'Agent error: ' + e.message; S.history.pop(); });
  }
  $('ask').addEventListener('submit', function (e) { e.preventDefault(); var v = $('askIn').value; $('askIn').value = ''; ask(v); });
  chat.addEventListener('click', function (e) {
    var c = e.target.closest('[data-ask]'); if (c) ask(c.dataset.ask);
    var g = e.target.closest('[data-goto]'); if (g) document.querySelector('.a-tabs [data-tab="' + g.dataset.goto + '"]').click();
  });

  /* ---------- wallet ---------- */
  var eth = window.ethereum;
  function setAccount(a) {
    S.account = a || null;
    $('walletBtn').textContent = a ? short(a) : 'Connect wallet';
    checkChain().then(function () { updateExec(); refreshBalance(); });
  }
  function checkChain() {
    if (!eth || !S.account) { S.chainOk = false; return Promise.resolve(); }
    return eth.request({ method: 'eth_chainId' }).then(function (id) { S.chainOk = parseInt(id, 16) === CHAIN_ID; });
  }
  function ensureChain() {
    return eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: CHAIN_HEX }] }).catch(function (e) {
      if (e.code !== 4902 && !(e.data && e.data.originalError && e.data.originalError.code === 4902)) throw e;
      return eth.request({ method: 'wallet_addEthereumChain', params: [{ chainId: CHAIN_HEX, chainName: 'Robinhood Chain', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: ['https://rpc.mainnet.chain.robinhood.com', 'https://robinhood.drpc.org'], blockExplorerUrls: [EXPLORER] }] });
    }).then(checkChain);
  }
  function connect() {
    if (!eth) { toast('No browser wallet found. Install MetaMask, Rabby or another EIP-1193 wallet.', true); return Promise.reject(new Error('no wallet')); }
    return eth.request({ method: 'eth_requestAccounts' }).then(function (a) { setAccount(a[0]); return ensureChain(); }).then(function () { updateExec(); refreshBalance(); });
  }
  $('walletBtn').addEventListener('click', function () { if (!S.account) connect().catch(function (e) { if (e.message !== 'no wallet') toast(e.message, true); }); else window.open(EXPLORER + '/address/' + S.account, '_blank', 'noopener'); });
  if (eth) {
    eth.request({ method: 'eth_accounts' }).then(function (a) { if (a && a[0]) setAccount(a[0]); }).catch(function () {});
    eth.on && eth.on('accountsChanged', function (a) { setAccount(a[0]); });
    eth.on && eth.on('chainChanged', function () { checkChain().then(function () { updateExec(); refreshBalance(); }); });
  }

  function waitReceipt(hash) {
    var start = Date.now();
    return new Promise(function (res, rej) {
      (function poll() {
        eth.request({ method: 'eth_getTransactionReceipt', params: [hash] }).then(function (r) {
          if (r) return r.status === '0x1' ? res(r) : rej(new Error('Transaction reverted: ' + hash));
          if (Date.now() - start > 180000) return rej(new Error('No receipt after 3 minutes: ' + hash));
          setTimeout(poll, 1500);
        }).catch(function () { setTimeout(poll, 2500); });
      })();
    });
  }
  function txLine(label, hash) { var d = document.createElement('div'); d.innerHTML = esc(label) + ' <a href="' + EXPLORER + '/tx/' + esc(hash) + '" target="_blank" rel="noopener">' + esc(short(hash)) + ' ↗</a>'; $('txs').prepend(d); }

  /** Exact decimal string to a BigInt of the token's smallest unit, and back. */
  function toUnits(v, d) { var p = String(v).split('.'); return BigInt((p[0] || '0') + ((p[1] || '') + '0'.repeat(d)).slice(0, d)); }
  function fromUnits(x, d) { var s = x.toString().padStart(d + 1, '0'); return s.slice(0, -d) + '.' + s.slice(-d); }
  function held(token) { return api('balances?owner=' + S.account + '&token=' + token).then(function (b) { return b.token || '0'; }); }

  /** Builds one swap on the server, then has the user's wallet sign it (approvals first where the token needs them). */
  function leg(req, label, ready) {
    function build() { return api('tx/build', req); }
    return (ready ? Promise.resolve(ready) : build()).then(function (b) {
      if (!b.approvals.length) return b;
      var n = b.approvals.length + 1;
      return b.approvals.reduce(function (p, a, i) {
        return p.then(function () {
          toast(label + 'Step ' + (i + 1) + ' of ' + n + ': allow ' + (a.spender || 'Uniswap') + ' to use this ' + (a.symbol || b.quote.symbol));
          return eth.request({ method: 'eth_sendTransaction', params: [{ from: S.account, to: a.to, data: a.data, value: '0x0' }] });
        }).then(function (h) { txLine('Approve', h); return waitReceipt(h); });
      }, Promise.resolve()).then(build).then(function (b2) {
        if (b2.approvals.length) throw new Error('The approval did not go through for the full amount. Nothing was swapped; please try again.');
        toast(label + 'Step ' + n + ' of ' + n + ': confirm the swap'); return b2;
      });
    }).then(function (b) {
      if (/^would fail/.test(b.simulation)) throw new Error('Simulation says this swap ' + b.simulation + '. Nothing was sent.');
      return eth.request({ method: 'eth_sendTransaction', params: [{ from: S.account, to: b.tx.to, data: b.tx.data, value: b.tx.value }] })
        .then(function (h) { txLine((req.side === 'buy' ? 'Buy ' : 'Sell ') + b.quote.symbol, h); toast(label + 'Sent. Waiting for confirmation…'); return waitReceipt(h).then(function () { return { hash: h, built: b }; }); });
    });
  }

  /** A swap. Pons tokens paired with another token than ETH take two in a row: the second spends exactly what the first brought in. */
  function swap(token, side, amount, slippageBps) {
    var req = { token: token, side: side, amount: String(amount), slippageBps: slippageBps, from: S.account }, before, next;
    var chain = S.chainOk ? Promise.resolve() : ensureChain();
    return chain.then(function () { return api('tx/build', req); }).then(function (b) {
      next = b.next; if (!next) return leg(req, '', b);
      return held(next.spend).then(function (v) { before = toUnits(v, next.decimals); return leg(req, 'Swap 1 of 2. '); }).then(function () {
        // the node that answers may be a moment behind the one that confirmed
        return new Promise(function (res, rej) {
          var tries = 0;
          (function look() {
            held(next.spend).then(function (v) { var got = toUnits(v, next.decimals) - before; if (got > 0n) return res(got); again(); }).catch(again);
            function again() { if (++tries > 15) rej(new Error('The first swap went through, but its ' + next.symbol + ' does not show yet. It is in your wallet; the second swap was not sent.')); else setTimeout(look, 1500); }
          })();
        });
      }).then(function (got) {
        return leg({ token: next.token, side: next.side, amount: fromUnits(got, next.decimals), slippageBps: slippageBps, from: S.account, payWith: next.payWith }, 'Swap 2 of 2. ')
          .catch(function (e) { throw new Error('The second swap did not go through, so you now hold the ' + next.symbol + ' from the first one. ' + e.message); });
      });
    });
  }

  /* ---------- trade panel ---------- */
  var quoteSeq = 0;
  function sideLabels() {
    var sym = S.info && S.info.symbol || 'token';
    $('amtLab').textContent = S.side === 'buy' ? 'You pay (ETH)' : 'You sell (' + sym + ')';
    $('quick').innerHTML = S.side === 'buy' ? ['0.001', '0.005', '0.01', '0.05'].map(function (v) { return '<button data-v="' + v + '">' + v + ' ETH</button>'; }).join('') : ['25', '50', '100'].map(function (v) { return '<button data-p="' + v + '">' + v + '%</button>'; }).join('');
  }
  $('side').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return; S.side = b.dataset.side;
    [].forEach.call(this.children, function (c) { c.classList.toggle('on', c === b); });
    $('amt').value = S.side === 'buy' ? '0.001' : ''; sideLabels(); updateExec(); refreshQuote();
  });
  $('quick').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    if (b.dataset.v) $('amt').value = b.dataset.v;
    if (b.dataset.p) { var bal = Number(S.tokenBal || 0); if (!bal) { toast(S.account ? 'No ' + (S.info && S.info.symbol) + ' in this wallet' : 'Connect a wallet first'); return; } $('amt').value = String(+(bal * b.dataset.p / 100).toPrecision(12)); }
    refreshQuote();
  });
  $('amt').addEventListener('input', debounce(refreshQuote, 350));
  $('slip').addEventListener('input', debounce(refreshQuote, 350));

  function refreshQuote() {
    var a = Number($('amt').value), box = $('qbox'), seq = ++quoteSeq;
    if (!S.token || !(a > 0)) { box.textContent = 'Enter an amount'; return; }
    box.textContent = 'Quoting on-chain…';
    api('quote', { token: S.token, side: S.side, amount: String(a) }).then(function (r) {
      if (seq !== quoteSeq) return;
      var slip = Number($('slip').value) || 1, min = Number(r.amountOut) * (1 - slip / 100), ethPx = S.status && S.status.ethUsd;
      var execPx = S.side === 'buy' ? Number(r.amountIn) * ethPx / Number(r.amountOut) : Number(r.amountOut) * ethPx / Number(r.amountIn);
      var impact = S.live ? (S.side === 'buy' ? execPx / S.live - 1 : 1 - execPx / S.live) * 100 : null;
      var outSym = S.side === 'buy' ? r.symbol : 'ETH', back = r.route.sellBackEth == null ? null : Number(r.route.sellBackEth) / Number(r.amountIn), warn = '';
      if (back != null && back < 0.85) warn += '<br><span class="warn">Selling straight back would return only ' + Math.round(back * 100) + '% of your ETH (pool fees, taxes or thin liquidity).</span>';
      if (r.route.version === 'pons' && r.route.path.length > 2) warn += '<br>Two swaps in a row: ' + r.route.path.map(esc).join(' → ') + '. Your wallet asks you to confirm each one.';
      if (r.route.partial) warn += '<br><span class="warn">This order takes the last tokens on the curve. The part of your ETH that is not needed comes back.</span>';
      if (r.route.snipeBps) warn += '<br><span class="warn">Launch tax right now: ' + (r.route.snipeBps / 100).toFixed(0) + '% of what you pay. It falls to zero within seconds of the launch, so waiting is cheaper.</span>';
      if (r.route.poorSellBack) warn += '<br><span class="warn">Selling straight back would return less than 85% of your ETH (pool fees, taxes or thin liquidity).</span>';
      if (r.route.emptyPool) warn += '<br><span class="warn">This pool holds almost no money of its own yet. You could sell back only against what you and later buyers put in.</span>';
      if (r.route.customHook) warn += '<br><span class="warn">This pool runs its own code (a custom v4 hook), which can change fees or block sales later.</span>';
      box.innerHTML = 'You get ≈ <b>' + amt(r.amountOut) + ' ' + esc(outSym) + '</b><br>Minimum ' + amt(min) + ' ' + esc(outSym) + ' (' + slip + '% slippage)<br>Price ' + px(execPx) + (impact != null ? ' · impact <span class="' + (impact > 3 ? 'warn' : '') + '">' + impact.toFixed(2) + '%</span>' : '') + '<br>Route: ' + r.route.path.map(esc).join(' → ') + ' · ' + esc(venue(r.route.version)) + warn;
    }).catch(function (e) { if (seq === quoteSeq) box.innerHTML = '<span class="warn">' + esc(e.message) + '</span>'; });
  }
  function updateExec() {
    var b = $('exec'); b.className = 'btn lg exec ' + S.side;
    if (!eth) { b.disabled = false; b.textContent = 'Install a wallet'; return; }
    if (!S.account) { b.disabled = false; b.textContent = 'Connect wallet'; return; }
    if (!S.chainOk) { b.disabled = false; b.textContent = 'Switch to Robinhood Chain'; return; }
    b.disabled = !S.route;
    b.textContent = (S.side === 'buy' ? 'Buy ' : 'Sell ') + (S.info && S.info.symbol || '');
  }
  $('exec').addEventListener('click', function () {
    if (!eth) { window.open('https://metamask.io', '_blank', 'noopener'); return; }
    if (!S.account) { connect().catch(function (e) { toast(e.message, true); }); return; }
    if (!S.chainOk) { ensureChain().then(updateExec).catch(function (e) { toast(e.message, true); }); return; }
    var a = Number($('amt').value); if (!(a > 0)) { toast('Enter an amount', true); return; }
    var btn = this; btn.disabled = true; btn.textContent = 'Confirm in your wallet…';
    swap(S.token, S.side, a, Math.round((Number($('slip').value) || 1) * 100)).then(function (r) { toast('Confirmed: ' + short(r.hash)); refreshBalance(); })
      .catch(function (e) { toast(e.code === 4001 ? 'Rejected in wallet' : e.message, true); })
      .then(function () { btn.disabled = false; updateExec(); });
  });
  function refreshBalance() {
    if (!S.account || !S.token) { $('bal').textContent = ''; S.tokenBal = 0; return; }
    api('balances?owner=' + S.account + '&token=' + S.token).then(function (b) {
      S.tokenBal = Number(b.token || 0);
      $('bal').innerHTML = 'Wallet: ' + amt(b.eth) + ' ETH · ' + amt(b.token) + ' ' + esc(S.info && S.info.symbol || '');
    }).catch(function () {});
  }

  /* ---------- automations ---------- */
  var form = $('ruleForm');
  function syncForm() {
    var t = form.type.value;
    form.querySelectorAll('[data-for]').forEach(function (r) { var f = r.dataset.for; r.hidden = !(f === t || (f === 'price' && /^price_/.test(t))); });
    if (/^price_/.test(t) && !form.price.value && S.live) form.price.value = (+(S.live * (t === 'price_below' ? 0.95 : 1.05)).toPrecision(4));
  }
  form.type.addEventListener('change', syncForm);
  function ruleFromForm() {
    var f = form, t = f.type.value, n = function (x) { return x.value === '' ? null : Number(x.value); };
    var trig = { type: t };
    if (t === 'pct_move') { trig.value = n(f.pct); trig.windowMin = n(f.win); }
    if (/^price_/.test(t)) trig.value = n(f.price);
    if (t === 'whale_convergence') { trig.minWallets = n(f.wallets); trig.minUsd = n(f.minUsd); trig.windowMin = n(f.wwin); }
    var sym = S.info && S.info.symbol || '';
    return { token: S.token, symbol: sym, name: sym + ' · ' + describeTrigger(trig), trigger: trig, exits: { stopLossPct: n(f.sl), takeProfitPct: n(f.tp), trailPct: n(f.tr) }, limits: { amountEth: n(f.amount), cooldownMin: n(f.cool), dailyLossEth: n(f.dl) } };
  }
  function describeTrigger(t) {
    if (t.type === 'pct_move') return (t.value >= 0 ? 'up ' : 'down ') + Math.abs(t.value) + '% in ' + t.windowMin + 'm';
    if (t.type === 'price_below') return 'below ' + px(t.value);
    if (t.type === 'price_above') return 'above ' + px(t.value);
    return t.minWallets + ' wallets buy ≥ $' + t.minUsd + ' in ' + t.windowMin + 'm';
  }
  function describeExits(e) { var a = []; if (e.stopLossPct) a.push('SL ' + e.stopLossPct + '%'); if (e.takeProfitPct) a.push('TP ' + e.takeProfitPct + '%'); if (e.trailPct) a.push('trail ' + e.trailPct + '%'); return a.join(' · ') || 'no exits'; }

  function renderBacktest(el, r) {
    var curve = r.curve || [], W = 280, H = 60, lo = Infinity, hi = -Infinity;
    curve.forEach(function (p) { lo = Math.min(lo, p[1]); hi = Math.max(hi, p[1]); }); if (hi === lo) { hi += 0.01; lo -= 0.01; }
    var d = curve.map(function (p, i) { return (i ? 'L' : 'M') + (i / Math.max(1, curve.length - 1) * W).toFixed(1) + ' ' + (4 + (hi - p[1]) / (hi - lo) * (H - 8)).toFixed(1); }).join(' ');
    var y1 = 4 + (hi - 1) / (hi - lo) * (H - 8);
    el.innerHTML = '<div class="k"><div><span>Result</span><b class="' + (r.totalPct >= 0 ? 'up' : 'dn') + '">' + pct(r.totalPct) + '</b></div><div><span>Trades</span><b>' + r.trades.length + '</b></div><div><span>Win rate</span><b>' + (r.winRate == null ? '—' : r.winRate.toFixed(0) + '%') + '</b></div><div><span>Max DD</span><b>' + r.maxDrawdownPct.toFixed(1) + '%</b></div></div>' +
      '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none"><line x1="0" x2="' + W + '" y1="' + y1 + '" y2="' + y1 + '" stroke="' + C.line2 + '" stroke-dasharray="2 3"/><path d="' + d + '" fill="none" stroke="' + (r.totalPct >= 0 ? C.gain : C.loss) + '" stroke-width="1.5"/></svg>' +
      'Holding over the same ' + Math.round((r.to - r.from) / 3600) + 'h: ' + pct(r.holdPct) + (r.open ? ' · position still open (' + pct(r.open.pct) + ')' : '') + '<br><span style="color:var(--t3)">' + esc(r.note) + '</span>';
  }
  $('btBtn').addEventListener('click', function () {
    var out = $('btOut'); out.textContent = 'Backtesting on recent candles…';
    api('rules/backtest', ruleFromForm()).then(function (r) { renderBacktest(out, r); }).catch(function (e) { out.innerHTML = '<span class="dn">' + esc(e.message) + '</span>'; });
  });
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    api('rules', Object.assign(ruleFromForm(), { mode: 'draft' })).then(function () { toast('Saved as draft'); loadRules(); }).catch(function (e) { toast(e.message, true); });
  });

  function loadRules() {
    if (S.role !== 'owner') return Promise.resolve();
    return Promise.all([api('rules'), api('orders'), api('log')]).then(function (x) {
      S.rules = x[0]; S.orders = x[1]; renderRules(); renderOrders(x[2]);
    }).catch(function () {});
  }
  function renderRules() {
    var el = $('ruleList');
    if (!S.rules.length) { el.innerHTML = '<div class="empty-note">No rules yet. Make one above, or ask the agent to draft one.</div>'; return; }
    el.innerHTML = S.rules.map(function (r) {
      var st = r.stats || {}, o = st.open;
      return '<div class="rcard" data-id="' + esc(r.id) + '"><div class="top"><b>' + esc(r.name) + '</b><div class="mode">' + ['draft', 'paper', 'live'].map(function (m) { return '<button data-m="' + m + '" class="' + (r.mode === m ? 'on' : '') + '">' + m + '</button>'; }).join('') + '</div></div>' +
        '<small>When ' + esc(describeTrigger(r.trigger)) + ' → buy ' + r.limits.amountEth + ' ETH · ' + esc(describeExits(r.exits)) + ' · cooldown ' + r.limits.cooldownMin + 'm</small>' +
        (r.mode !== 'draft' ? '<small>' + (o ? 'Open since ' + ago(o.t) + ' at ' + px(o.entryPx) + ' → <span class="' + (o.pct >= 0 ? 'up' : 'dn') + '">' + pct(o.pct) + '</span> · ' : 'Watching · ') + st.trades + ' closed, ' + st.wins + ' won, PnL <span class="' + (st.pnlEth >= 0 ? 'up' : 'dn') + '">' + (st.pnlEth >= 0 ? '+' : '') + st.pnlEth.toFixed(5) + ' ETH</span>' + (r.state.paused ? ' · <span class="dn">paused</span>' : '') + '</small>' : '') +
        '<div class="acts"><span class="by">' + esc(r.createdBy) + '</span><button data-act="bt">Backtest</button><button data-act="open">Show ' + esc(r.symbol || 'token') + '</button><button data-act="del">Delete</button></div><div class="bt"></div></div>';
    }).join('');
  }
  $('ruleList').addEventListener('click', function (e) {
    var card = e.target.closest('.rcard'); if (!card) return; var id = card.dataset.id, r = S.rules.filter(function (x) { return x.id === id; })[0];
    var m = e.target.closest('[data-m]');
    if (m && m.dataset.m !== r.mode) {
      var auto = S.status && S.status.autoExecute;
      if (m.dataset.m === 'live' && !confirm('Go live with "' + r.name + '"?\n\n' + (auto ? 'The server has AUTO_EXECUTE on: it will send swaps from the bot wallet ' + S.status.bot.address + ' (max ' + S.status.bot.maxTradeEth + ' ETH per trade, ' + S.status.bot.dailyMaxEth + ' ETH per day).' : 'When it fires, an order appears in the Orders tab and nothing happens until you sign it in your wallet.') + '\n\nThis is real money on Robinhood Chain mainnet.')) return;
      api('rules/' + id, { mode: m.dataset.m }, 'PATCH').then(function () { toast(r.name + ' → ' + m.dataset.m); loadRules(); }).catch(function (e2) { toast(e2.message, true); });
      return;
    }
    var a = e.target.closest('[data-act]'); if (!a) return;
    if (a.dataset.act === 'del' && confirm('Delete "' + r.name + '"?')) api('rules/' + id, null, 'DELETE').then(loadRules);
    if (a.dataset.act === 'open') loadToken(r.token);
    if (a.dataset.act === 'bt') { var out = card.querySelector('.bt'); out.textContent = 'Backtesting…'; api('rules/backtest', { id: id, token: r.token, trigger: r.trigger, exits: r.exits, limits: r.limits }).then(function (b) { renderBacktest(out, b); }).catch(function (e2) { out.innerHTML = '<span class="dn">' + esc(e2.message) + '</span>'; }); }
  });

  function renderOrders(log) {
    var pend = S.orders.filter(function (o) { return o.status === 'pending'; });
    $('pendCount').textContent = pend.length || '';
    $('orderList').innerHTML = pend.length ? pend.map(function (o) {
      return '<div class="ocard" data-id="' + esc(o.id) + '"><b>' + (o.side === 'buy' ? '<span class="up">BUY</span> ' + o.amountEth + ' ETH of ' : '<span class="dn">SELL</span> ' + amt(o.amount) + ' ') + esc(o.symbol || short(o.token)) + '</b><small style="color:var(--t3)">' + esc(o.ruleName) + ' · ' + esc(o.reason) + ' · ' + ago(o.createdAt) + ' ago at ' + px(o.priceUsd) + '</small><div class="acts"><button class="btn" data-act="sign">Review & sign</button><button class="ghost" data-act="reject">Reject</button></div></div>';
    }).join('') : '<div class="empty-note">Nothing to sign. Live rules put their orders here.</div>';
    var done = S.orders.filter(function (o) { return o.status !== 'pending'; }).slice(0, 10);
    $('logList').innerHTML = done.map(function (o) { return '<div><span>' + ago(o.settledAt || o.createdAt) + '</span>' + esc(o.side + ' ' + (o.symbol || '') + ' ' + o.status) + (o.txHash ? ' <a href="' + EXPLORER + '/tx/' + esc(o.txHash) + '" target="_blank" rel="noopener">tx ↗</a>' : '') + '</div>'; }).join('') +
      (log || []).slice(0, 40).map(function (l) { return '<div><span>' + ago(l.t) + '</span>' + esc(l.msg) + '</div>'; }).join('') || '<div class="empty-note">The engine checks paper and live rules every minute.</div>';
  }
  $('orderList').addEventListener('click', function (e) {
    var a = e.target.closest('[data-act]'); if (!a) return; var id = a.closest('.ocard').dataset.id, o = S.orders.filter(function (x) { return x.id === id; })[0];
    if (a.dataset.act === 'reject') { api('orders/' + id, { status: 'rejected' }).then(loadRules); return; }
    if (!S.account) { connect().catch(function (e2) { toast(e2.message, true); }); return; }
    if (!confirm((o.side === 'buy' ? 'Buy ' + o.amountEth + ' ETH of ' : 'Sell ' + amt(o.amount) + ' ') + (o.symbol || 'token') + ' now?\nYour wallet will show the exact transaction.')) return;
    a.disabled = true; a.textContent = 'Confirm in wallet…';
    swap(o.token, o.side, o.side === 'buy' ? o.amountEth : o.amount, 150).then(function (r) {
      return api('orders/' + id, { status: 'filled', txHash: r.hash, amountOut: r.built.quote.amountOut });
    }).then(function () { toast('Order filled'); loadRules(); refreshBalance(); })
      .catch(function (e2) { toast(e2.code === 4001 ? 'Rejected in wallet (order stays pending)' : e2.message, true); a.disabled = false; a.textContent = 'Review & sign'; });
  });

  /* ---------- polling ---------- */
  function every(ms, fn) { setInterval(function () { if (!document.hidden) fn(); }, ms); }
  every(10000, function () { var t = S.token; if (t && S.route) api('price/' + S.token).then(function (p) { if (S.token === t) setPrice(p.priceUsd); }).catch(function () {}); });
  every(30000, loadTrades);
  every(90000, loadTraders); // also picks up again after a busy spell
  every(60000, function () { loadCandles(); loadStatus(); });
  every(15000, loadRules);
  every(20000, refreshBalance);
  every(120000, loadKols);
  every(180000, loadHolders);
  var rz; addEventListener('resize', function () { clearTimeout(rz); rz = setTimeout(function () { renderPrice(); renderTrades(); }, 120); });

  /* ---------- start ---------- */
  if (window.Crystal) Crystal.drawMarks();
  var start = new URLSearchParams(location.search).get('token');
  try { start = start || localStorage.getItem('amx-token'); } catch (e) {}
  if (!/^0x[a-fA-F0-9]{40}$/.test(start || '')) start = DEFAULT_TOKEN;
  sideLabels(); updateExec(); syncForm();
  loadStatus(); // chain status and the token load in parallel, so the board paints as soon as token data arrives
  wsLoad(start).then(function (t) { loadToken(t); });
})();
