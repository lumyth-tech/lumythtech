/* The desk demo in the hero: a question to the agent, and the desk opening on that token. Data is live from Robinhood Chain (/api/public/showcase);
   generated data is only a fallback when that call fails. */
(function () {
  'use strict';
  var NS = 'http://www.w3.org/2000/svg';
  var C = { gain: '#5eead4', loss: '#fb7185', line: '#262036', line2: '#352d4a', t2: '#a8a1bb', t3: '#857e9d', acc: '#b794ff', t1: '#ece9f4' };
  var seed = 7; function rnd() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }
  function $(id) { return document.getElementById(id); }
  function svgEl(n, a) { var e = document.createElementNS(NS, n); for (var k in a) e.setAttribute(k, a[k]); return e; }
  function size(svg) { var r = svg.getBoundingClientRect(); return [Math.max(40, r.width), Math.max(30, r.height)]; }
  function clear(svg) { while (svg.firstChild) svg.removeChild(svg.firstChild); }

  /* ---------- data ---------- */
  var candles = [], p = 1.62;
  for (var i = 0; i < 46; i++) { var o = p, c = o + (rnd() - 0.44) * 0.05; candles.push({ o: o, c: c, h: Math.max(o, c) + rnd() * 0.025, l: Math.min(o, c) - rnd() * 0.025 }); p = c; }
  var shift = 1.87 - p; candles.forEach(function (k) { k.o += shift; k.c += shift; k.h += shift; k.l += shift; });
  function walk(n, v, drift, vol) { var a = []; for (var i = 0; i < n; i++) { v += (rnd() - 0.5 + drift) * vol; a.push(v); } return a; }
  var mcap = walk(50, 10, 0.08, 1), hold = walk(50, 10, 0.1, .8);
  var flow = []; for (i = 0; i < 64; i++) flow.push([rnd() * (0.4 + 0.6 * Math.abs(Math.sin(i * .21))), rnd() * (0.35 + 0.5 * Math.abs(Math.cos(i * .17)))]);
  var smart = []; for (i = 0; i < 16; i++) smart.push(Math.round(rnd() * 3 + (i > 9 ? i - 7 : 1)));

  /* ---------- live data ---------- */
  var L = null, SYM = 'PONS', clusters = null, smartLab = '\u2212110m';
  function usd(v, sign) {
    if (v == null || !isFinite(v)) return '\u2014';
    var a = Math.abs(v), pre = (sign ? (v < 0 ? '\u2212' : '+') : (v < 0 ? '\u2212' : '')) + '$';
    if (a >= 1e9) return pre + (a / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return pre + (a / 1e6).toFixed(2) + 'M';
    if (a >= 1e3) return pre + (a / 1e3).toFixed(1) + 'K';
    if (a >= 1) return pre + a.toFixed(2);
    return pre + (a ? a.toFixed(Math.min(12, 2 - Math.floor(Math.log10(a)))).replace(/0+$/, '').replace(/\.$/, '') : '0');
  }
  function amt(x) { x = Number(x); return x >= 1000 ? x.toLocaleString('en-US', { maximumFractionDigits: 0 }) : x >= 1 ? x.toFixed(2) : x.toPrecision(3); }
  function pctTag(x) { return x == null || !isFinite(x) ? '' : '<small' + (x < 0 ? ' class="dn"' : '') + '>' + (x >= 0 ? '+' : '\u2212') + Math.abs(x).toFixed(1) + '%</small>'; }
  function mins(m) { return m >= 120 ? Math.round(m / 60) + 'h' : m + 'm'; }
  function setHtml(id, h) { var e = $(id); if (e) e.innerHTML = h; }
  function setText(id, t) { var e = $(id); if (e) e.textContent = t; }
  function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  function apply(j) {
    if (!j || !j.candles || j.candles.length < 8) return;
    L = j; SYM = String(j.symbol || 'TOKEN').toUpperCase().slice(0, 12);
    candles = j.candles.map(function (k) { return { o: k.o, c: k.c, h: k.h, l: k.l }; });
    mcap = j.mcapSeries; hold = j.volSeries;
    flow = j.flow.slice(-64); smart = j.bigTrades.buckets;
    var ch = j.change || {}, s = esc(SYM);
    setText('dMode', 'LIVE'); setText('sess', 'Live data from Robinhood Chain');
    setText('sugg1', 'How is ' + SYM + ' doing?');
    setText('pxName', SYM + ' \u00b7 Price');
    if (j.priceUsd) setHtml('pxBig', usd(j.priceUsd) + pctTag(ch.h24));
    setHtml('mcapBig', usd(j.mcapUsd) + pctTag(ch.h24));
    setText('holdName', 'Volume'); setHtml('holdBig', usd(j.volume24) + (j.holders ? '<small class="n">' + j.holders.toLocaleString('en-US') + ' holders</small>' : ''));
    setText('flowTf', mins(j.flowWindowMin));
    setHtml('flowBig', usd(j.netBuyUsd, true) + '<small class="n">net ' + (j.netBuyUsd >= 0 ? 'buy' : 'sell') + '</small>');
    if (j.dist) {
      setText('clusName', 'Holder concentration');
      setHtml('clusBig', j.dist.top10.toFixed(1) + '%<small class="n">top 10 wallets</small>');
      clusters = [{ x: 150, y: 30, n: 10, col: C.t2, lab: 'Rest \u00b7 ' + j.dist.rest.toFixed(0) + '%', r: 8 + j.dist.rest / 5 },
        { x: 160, y: 66, n: 10 + Math.round(j.dist.top10 / 5), col: C.loss, lab: 'Top 10 \u00b7 ' + j.dist.top10.toFixed(0) + '%', r: 8 + j.dist.top10 / 5 },
        { x: 118, y: 92, n: 6 + Math.round(j.dist.mid / 5), col: C.gain, lab: '11\u201350 \u00b7 ' + j.dist.mid.toFixed(0) + '%', r: 8 + j.dist.mid / 5 }];
    } else {
      // No holder split from the data source for this token: show pool liquidity instead of inventing clusters.
      setText('clusName', 'Pool liquidity'); setHtml('clusBig', usd(j.liquidityUsd) + '<small class="n">' + esc(String(j.dex || 'pool').replace(/-robinhood$/, '')) + '</small>');
      clusters = [];
    }
    setText('smartName', 'Large trades'); setText('smartTf', '\u2265' + usd(j.bigTrades.cutUsd));
    setHtml('smartBig', j.bigTrades.total + '<small class="n">in ' + mins(j.flowWindowMin) + '</small>');
    smartLab = '\u2212' + mins(j.flowWindowMin);
    var q = j.quote;
    if (q) setHtml('swBox', [['You get', '≈ ' + amt(q.out) + ' ' + s], ['Route', q.path.map(esc).join(' → ')], ['Lumyth fee', 'None'], ['Signed in', 'Your wallet']].map(function (r) { return '<div><span>' + r[0] + '</span><b>' + r[1] + '</b></div>'; }).join(''));
    How.fill(j, usd);
    if (started) renderAll(false);
  }
  function load() { return fetch('/api/public/showcase').then(function (r) { return r.ok ? r.json() : null; }).then(apply).catch(function () {}).then(function () { if (!L) How.fill(example(), usd); }); }
  // Only when the live feed cannot be reached: the same screens with made-up numbers, marked "example".
  function example() { return { example: true, symbol: SYM, priceUsd: 1.87, change: { h1: 0.8, h24: 3.1 }, mcapUsd: 1.87e6, liquidityUsd: 214e3, volume24: 96e3, holders: 8214, dist: { top10: 31, mid: 24, rest: 45 }, candles: candles, flow: flow, flowWindowMin: 120, netBuyUsd: 2140 }; }
  var loading = load();

  /* ---------- renderers ---------- */
  function renderPrice(anim) {
    var svg = $('chPrice'), s = size(svg), W = s[0], H = s[1], pad = Math.max(44, usd(candles[candles.length - 1].c).length * 5.5 + 16); clear(svg); svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    var hi = -1e9, lo = 1e9; candles.forEach(function (k) { hi = Math.max(hi, k.h); lo = Math.min(lo, k.l); });
    var y = function (v) { return 8 + (hi - v) / (hi - lo) * (H - 22); }, cw = (W - pad) / candles.length;
    for (var g = 0; g < 4; g++) {
      var v = lo + (hi - lo) * (g + .5) / 4, yy = y(v);
      svg.appendChild(svgEl('line', { x1: 0, x2: W - pad + 4, y1: yy, y2: yy, stroke: C.line, 'stroke-dasharray': '2 4' }));
      var tx = svgEl('text', { x: W - pad + 8, y: yy + 3, fill: C.t3, 'font-size': 9, 'font-family': 'Geist Mono, monospace' }); tx.textContent = usd(v); svg.appendChild(tx);
    }
    candles.forEach(function (k, i) {
      var up = k.c >= k.o, col = up ? C.gain : C.loss, x = i * cw + cw / 2, gg = svgEl('g', {});
      gg.appendChild(svgEl('line', { x1: x, x2: x, y1: y(k.h), y2: y(k.l), stroke: col, 'stroke-width': 1 }));
      gg.appendChild(svgEl('rect', { x: x - cw * .32, y: y(Math.max(k.o, k.c)), width: cw * .64, height: Math.max(1, Math.abs(y(k.o) - y(k.c))), fill: col, opacity: up ? .95 : .8 }));
      if (anim) { gg.style.transformOrigin = x + 'px ' + y((k.o + k.c) / 2) + 'px'; gg.style.transform = 'scaleY(0)'; gg.style.transition = 'transform .5s cubic-bezier(.2,.8,.2,1) ' + (i * 18) + 'ms'; requestAnimationFrame(function () { requestAnimationFrame(function () { gg.style.transform = 'none'; }); }); }
      svg.appendChild(gg);
    });
    var last = candles[candles.length - 1], ly = y(last.c), lc = last.c >= last.o ? C.gain : C.loss;
    svg.appendChild(svgEl('line', { x1: 0, x2: W - pad + 4, y1: ly, y2: ly, stroke: lc, 'stroke-dasharray': '1 3', opacity: .7 }));
    svg.appendChild(svgEl('rect', { x: W - pad + 4, y: ly - 7, width: pad - 6, height: 14, rx: 2, fill: lc }));
    var lt = svgEl('text', { x: W - pad + 8, y: ly + 3, fill: '#0b0912', 'font-size': 9, 'font-weight': 600, 'font-family': 'Geist Mono, monospace' }); lt.textContent = usd(last.c); svg.appendChild(lt);
    $('pxBig').innerHTML = usd(last.c) + (L ? pctTag(L.change && L.change.h24) : '<small>+3.1%</small>');
  }
  function renderLine(id, data, anim) {
    var svg = $(id), s = size(svg), W = s[0], H = s[1]; clear(svg); svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    var hi = Math.max.apply(0, data), lo = Math.min.apply(0, data), pts = data.map(function (v, i) { return [i / (data.length - 1) * (W - 10), 6 + (hi - v) / (hi - lo || 1) * (H - 14)]; });
    var d = pts.map(function (q, i) { return (i ? 'L' : 'M') + q[0].toFixed(1) + ' ' + q[1].toFixed(1); }).join(' ');
    var gid = id + 'g', defs = svgEl('defs', {}), lg = svgEl('linearGradient', { id: gid, x1: 0, x2: 0, y1: 0, y2: 1 });
    lg.appendChild(svgEl('stop', { offset: 0, 'stop-color': C.gain, 'stop-opacity': .22 })); lg.appendChild(svgEl('stop', { offset: 1, 'stop-color': C.gain, 'stop-opacity': 0 }));
    defs.appendChild(lg); svg.appendChild(defs);
    svg.appendChild(svgEl('path', { d: d + ' L' + (W - 10) + ' ' + H + ' L0 ' + H + ' Z', fill: 'url(#' + gid + ')' }));
    var path = svgEl('path', { d: d, fill: 'none', stroke: C.gain, 'stroke-width': 1.4 }); svg.appendChild(path);
    var e = pts[pts.length - 1]; svg.appendChild(svgEl('circle', { cx: e[0], cy: e[1], r: 3, fill: C.gain }));
    var ring = svgEl('circle', { cx: e[0], cy: e[1], r: 3, fill: 'none', stroke: C.gain }); ring.appendChild(svgEl('animate', { attributeName: 'r', values: '3;9', dur: '1.6s', repeatCount: 'indefinite' })); ring.appendChild(svgEl('animate', { attributeName: 'opacity', values: '1;0', dur: '1.6s', repeatCount: 'indefinite' })); svg.appendChild(ring);
    if (anim) { var L = path.getTotalLength(); path.style.strokeDasharray = L; path.style.strokeDashoffset = L; path.style.transition = 'stroke-dashoffset 1.4s cubic-bezier(.2,.8,.2,1)'; requestAnimationFrame(function () { requestAnimationFrame(function () { path.style.strokeDashoffset = 0; }); }); }
  }
  function renderFlow(anim) {
    var svg = $('chFlow'), s = size(svg), W = s[0], H = s[1], mid = H * .52; clear(svg); svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    var bw = W / flow.length, fm = 1e-9; flow.forEach(function (f) { fm = Math.max(fm, f[0], f[1]); });
    var tb = svgEl('text', { x: 0, y: 9, fill: C.gain, 'font-size': 8, 'font-family': 'Geist Mono, monospace' }); tb.textContent = 'BUYS'; svg.appendChild(tb);
    var ts = svgEl('text', { x: 0, y: H - 2, fill: C.loss, 'font-size': 8, 'font-family': 'Geist Mono, monospace' }); ts.textContent = 'SELLS'; svg.appendChild(ts);
    svg.appendChild(svgEl('line', { x1: 0, x2: W, y1: mid, y2: mid, stroke: C.line2 }));
    flow.forEach(function (f, i) {
      var x = i * bw + bw * .2, w = bw * .6, hb = f[0] / fm * (mid - 12), hs = f[1] / fm * (H - mid - 12);
      var b = svgEl('rect', { x: x, y: mid - hb, width: w, height: hb, fill: C.gain, opacity: .85 }), r = svgEl('rect', { x: x, y: mid, width: w, height: hs, fill: C.loss, opacity: .8 });
      if (anim) [b, r].forEach(function (el, j) { el.style.transformOrigin = '0 ' + mid + 'px'; el.style.transform = 'scaleY(0)'; el.style.transition = 'transform .6s cubic-bezier(.2,.8,.2,1) ' + (i * 12) + 'ms'; requestAnimationFrame(function () { requestAnimationFrame(function () { el.style.transform = 'none'; }); }); });
      svg.appendChild(b); svg.appendChild(r);
    });
  }
  function renderClusters() {
    var svg = $('chClus'); clear(svg); var s2 = 11;
    var groups = clusters || [{ x: 150, y: 30, n: 14, col: C.t2, lab: 'Rest', r: 16 }, { x: 160, y: 66, n: 22, col: C.loss, lab: 'Top 10 · 31%', r: 20 }, { x: 118, y: 92, n: 12, col: C.gain, lab: '11–50', r: 14 }];
    for (var i = 0; i < 70; i++) { var a = rnd() * 6.28, rr = 30 + rnd() * 60; svg.appendChild(svgEl('circle', { cx: 150 + Math.cos(a) * rr * 1.6, cy: 62 + Math.sin(a) * rr * .55, r: .9 + rnd(), fill: C.t3, opacity: .7 })); }
    groups.forEach(function (g) {
      for (var i = 0; i < g.n; i++) { var a = (s2 = (s2 * 16807) % 2147483647) / 2147483647 * 6.28, rr = rnd() * g.r; var x = g.x + Math.cos(a) * rr, y = g.y + Math.sin(a) * rr * .7; svg.appendChild(svgEl('line', { x1: g.x, y1: g.y, x2: x, y2: y, stroke: g.col, opacity: .25, 'stroke-width': .5 })); svg.appendChild(svgEl('circle', { cx: x, cy: y, r: 1.6 + rnd() * 1.6, fill: g.col })); }
      var t = svgEl('text', { x: g.x, y: g.y + 3, 'text-anchor': 'middle', fill: C.t1, 'font-size': 8, 'font-weight': 600, 'font-family': 'Geist, sans-serif', stroke: '#110e1a', 'stroke-width': 3, 'paint-order': 'stroke' }); t.textContent = g.lab; svg.appendChild(t);
    });
  }
  function renderSmart() {
    var svg = $('chSmart'), s = size(svg), W = s[0], H = s[1]; clear(svg); svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    var cols = smart.length, rows = 9, sm = Math.max.apply(0, smart.concat(1)), sc = sm > rows ? rows / sm : 1, cw = W / cols, ch = (H - 12) / rows, r = Math.min(cw, ch) * .3;
    smart.forEach(function (v, i) { v = Math.ceil(v * sc); for (var j = 0; j < rows; j++) { var on = j < v; svg.appendChild(svgEl('circle', { cx: i * cw + cw / 2, cy: H - 12 - j * ch - ch / 2, r: r, fill: on ? C.gain : C.line2, opacity: on ? (j === v - 1 ? 1 : .55) : 1 })); } });
    var t1 = svgEl('text', { x: 0, y: H - 1, fill: C.t3, 'font-size': 8, 'font-family': 'Geist Mono, monospace' }); t1.textContent = smartLab; svg.appendChild(t1);
    var t2 = svgEl('text', { x: W, y: H - 1, 'text-anchor': 'end', fill: C.t3, 'font-size': 8, 'font-family': 'Geist Mono, monospace' }); t2.textContent = 'now'; svg.appendChild(t2);
  }
  function renderAll(anim) {
    var b = $('board'); if (!b) return;
    renderPrice(anim); renderLine('chMcap', mcap, anim); renderLine('chHold', hold, anim); renderFlow(anim);
    if (b.classList.contains('full')) { renderClusters(); renderSmart(); }
  }

  /* ---------- the scripted conversation ---------- */
  var chat, input, timers = [];
  function after(ms, fn) { timers.push(setTimeout(fn, ms)); }
  function type(text, done) {
    input.textContent = ''; input.classList.add('typing'); var i = 0;
    (function step() { input.textContent = text.slice(0, ++i); if (i < text.length) after(22 + Math.random() * 26, step); else if (done) after(380, done); })();
  }
  function say(cls, html) { var m = document.createElement('div'); m.className = 'msg ' + cls; m.innerHTML = html; chat.appendChild(m); return m; }
  function send() { var t = input.textContent; say('me', t); input.textContent = 'Ask about any token'; input.classList.remove('typing'); return say('ai', '<span class="thinking"><i></i><i></i><i></i>&nbsp;Reading live data…</span>'); }
  function paneIn(group) { [].forEach.call(document.querySelectorAll('.pane[data-p="' + group + '"]'), function (p, i) { setTimeout(function () { p.classList.add('in'); }, i * 140); }); }

  var started = false;
  function play() {
    if (started) return; started = true; chat = $('chat'); input = $('dIn');
    var go = false; function begin() { if (!go) { go = true; script(); } }
    loading.then(begin); setTimeout(begin, 2500);
  }
  function script() {
    after(400, function () {
      type('How is ' + SYM + ' doing?', function () {
        $('sugg').style.display = 'none'; var th = send();
        after(700, function () {
          $('blank').classList.add('gone'); $('bdName').textContent = SYM;
          renderAll(true); paneIn(1);
          after(800, function () {
            var h24 = L && L.change && L.change.h24;
            th.innerHTML = L ? esc(SYM) + ' trades at ' + usd(L.priceUsd) + (h24 == null ? '' : ', ' + (h24 >= 0 ? 'up ' : 'down ') + Math.abs(h24).toFixed(1) + '% in 24 hours') + '. Market cap ' + usd(L.mcapUsd) + (L.holders ? ', ' + L.holders.toLocaleString('en-US') + ' holders' : '') + '.' : 'Example only: the live feed is not reachable right now.';
            after(1300, function () {
              type(L && L.dist ? 'Who holds it, and any large trades?' : 'Any large trades?', function () {
                var th2 = send();
                after(600, function () {
                  $('board').classList.add('full');
                  after(950, function () { renderAll(false); paneIn(2); });
                  after(1200, function () {
                    th2.innerHTML = L ? (L.dist ? 'The ten largest wallets hold ' + L.dist.top10.toFixed(1) + '% of the supply. ' : '') + L.bigTrades.total + ' trades were over ' + usd(L.bigTrades.cutUsd) + ' in the last ' + mins(L.flowWindowMin) + '.' : 'Example only: the ten largest wallets hold 31% of the supply.';
                    live();
                  });
                });
              });
            });
          });
        });
      });
    });
  }

  /* ---------- live ticks ---------- */
  var liveOn = false;
  function live() {
    if (liveOn) return; liveOn = true;
    if (L) { setInterval(function () { if (!document.hidden) load(); }, 60000); return; }
    setInterval(function () {
      if (document.hidden) return;
      var k = candles[candles.length - 1]; k.c += (Math.random() - 0.47) * 0.012; k.h = Math.max(k.h, k.c); k.l = Math.min(k.l, k.c);
      if (Math.random() < 0.18) { candles.shift(); candles.push({ o: k.c, c: k.c, h: k.c, l: k.c }); }
      flow.shift(); flow.push([Math.random() * .9, Math.random() * .7]);
      renderPrice(false); renderFlow(false);
    }, 1100);
  }
  var clk = 12 * 60 + 15; setInterval(function () { var c = $('clock'); if (!c) return; if (L) { var d = new Date(); clk = d.getHours() * 60 + d.getMinutes(); } else clk++; c.textContent = String(Math.floor(clk / 60) % 24).padStart(2, '0') + ':' + String(clk % 60).padStart(2, '0'); }, 4000);
  var rz; addEventListener('resize', function () { clearTimeout(rz); rz = setTimeout(function () { if (started) renderAll(false); }, 150); });

  window.Desk = { play: play, renderAll: renderAll };
})();
