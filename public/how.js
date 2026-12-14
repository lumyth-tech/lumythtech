/* "How it works": a small copy of the live desk that walks through what a member really does: find a token, read the
   desk, ask the agent, swap. Figures come from /api/public/showcase (through desk.js); nothing here trades. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var G = '#5eead4', R = '#fb7185', LINE = '#262036';
  var RM = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var rd = $('rd'), cur = -1, want = 0, J = null, U = null, timers = [], asked = false, searched = false;

  function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function pct(x) { return x == null || !isFinite(x) ? '' : '<em class="' + (x < 0 ? 'dn' : 'up') + '">' + (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(1) + '%</em>'; }
  function later(ms, fn) { timers.push(setTimeout(fn, RM ? 0 : ms)); }
  function ago(t) { var s = Math.max(0, (Date.now() - t) / 1000); return s < 60 ? Math.floor(s) + 's' : s < 3600 ? Math.floor(s / 60) + 'm' : Math.floor(s / 3600) + 'h'; }
  function num(x) { x = Number(x); return x >= 1000 ? x.toLocaleString('en-US', { maximumFractionDigits: 0 }) : x >= 1 ? x.toFixed(2) : x.toPrecision(3); }

  /* Charts are one SVG string each, stretched by the browser: no measuring and no redraw on resize. */
  function candles(cs) {
    var hi = -1 / 0, lo = 1 / 0, n = cs.length; cs.forEach(function (k) { hi = Math.max(hi, k.h); lo = Math.min(lo, k.l); });
    var y = function (v) { return (4 + (hi - v) / (hi - lo || 1) * 92).toFixed(2); }, o = '';
    [20, 50, 80].forEach(function (g) { o += '<path d="M0 ' + g + 'H' + n * 4 + '" stroke="' + LINE + '" vector-effect="non-scaling-stroke"/>'; });
    cs.forEach(function (k, i) {
      var c = k.c >= k.o ? G : R, x = i * 4 + 2, a = +y(Math.max(k.o, k.c)), b = +y(Math.min(k.o, k.c));
      o += '<path d="M' + x + ' ' + y(k.h) + 'V' + y(k.l) + '" stroke="' + c + '" vector-effect="non-scaling-stroke"/><rect x="' + (x - 1.35) + '" y="' + a + '" width="2.7" height="' + Math.max(0.8, b - a).toFixed(2) + '" fill="' + c + '"/>';
    });
    return '<svg viewBox="0 0 ' + n * 4 + ' 100" preserveAspectRatio="none">' + o + '</svg>';
  }
  function flow(f) {
    var m = 1e-9, o = '<path d="M0 50H' + f.length * 4 + '" stroke="#352d4a" vector-effect="non-scaling-stroke"/>';
    f.forEach(function (b) { m = Math.max(m, b[0], b[1]); });
    f.forEach(function (b, i) {
      var u = b[0] / m * 48, d = b[1] / m * 48, x = i * 4 + 0.7;
      o += '<rect x="' + x + '" y="' + (50 - u) + '" width="2.6" height="' + u + '" fill="' + G + '"/><rect x="' + x + '" y="50" width="2.6" height="' + d + '" fill="' + R + '"/>';
    });
    return '<svg viewBox="0 0 ' + f.length * 4 + ' 100" preserveAspectRatio="none">' + o + '</svg>';
  }
  function stat(k, v) { return '<div><span>' + k + '</span><b>' + v + '</b></div>'; }

  function fill(j, usd) {
    var first = !J; J = j; U = usd; var s = esc(String(j.symbol).slice(0, 12)), ch = j.change || {}, q = j.quote;
    $('rdMode').textContent = j.example ? 'example' : 'live';
    $('rdSym').textContent = String(j.symbol).slice(0, 12); $('rdAddr').textContent = j.address ? j.address.slice(0, 6) + '…' + j.address.slice(-4) : '';
    $('rdRes').innerHTML = [{ symbol: j.symbol, name: j.name, priceUsd: j.priceUsd, change24: ch.h24 }].concat(j.others || []).slice(0, 5).map(function (t, i) {
      return '<div' + (i ? '' : ' class="on"') + '><b>' + esc(t.symbol) + '</b><small>' + esc(String(t.name || '').split(' • ')[0]) + '</small><span>' + usd(t.priceUsd) + '</span>' + (pct(t.change24) || '<em></em>') + '</div>';
    }).join('');
    $('rdPx').innerHTML = usd(j.priceUsd) + pct(ch.h24);
    $('rdChart').innerHTML = candles(j.candles); $('rdFlow').innerHTML = flow(j.flow);
    $('rdFlowN').innerHTML = usd(j.netBuyUsd, true) + '<small>net ' + (j.netBuyUsd >= 0 ? 'buy' : 'sell') + '</small>';
    $('rdStats').innerHTML = stat('Market cap', usd(j.mcapUsd)) + stat('Liquidity', usd(j.liquidityUsd)) + stat('Volume 24h', usd(j.volume24)) + stat('Change 1h', pct(ch.h1) || '—');
    $('rdHold').textContent = j.holders ? j.holders.toLocaleString('en-US') : '—';
    $('rdDist').innerHTML = j.dist ? [['Top 10', j.dist.top10, R], ['11–50', j.dist.mid, '#b794ff'], ['Rest', j.dist.rest, G]].map(function (d) {
      return '<div><span>' + d[0] + '</span><i><u style="width:' + Math.min(100, d[1]).toFixed(1) + '%;background:' + d[2] + '"></u></i><b>' + d[1].toFixed(0) + '%</b></div>';
    }).join('') : '<small>The wallet count, and how much the largest wallets hold.</small>';
    $('rdTape').innerHTML = (j.recent || []).map(function (t) {
      return '<div><small>' + ago(t.t) + '</small><em class="' + (t.side === 'sell' ? 'dn">SELL' : 'up">BUY') + '</em><span>' + esc(t.from) + '</span><b>' + usd(t.usd) + '</b></div>';
    }).join('');
    $('rdQuote').innerHTML = q
      ? '<div>You get ≈ <b>' + num(q.out) + ' ' + s + '</b></div><div>Minimum ' + num(q.min) + ' ' + s + '</div><div>Route ' + q.path.map(esc).join(' → ') + '</div><div>Pools ' + (q.version === 'pons' ? 'Pons curve' : 'Uniswap ' + esc(q.version)) + '</div><div>Lumyth fee none</div>'
      : '<div>You get <b>a live quote</b></div><div>Uniswap v3, v4 and Pons</div><div>Lumyth fee: none</div>';
    if (asked) $('rdA').innerHTML = answer();
    if (searched) $('rdQ').textContent = j.symbol;
    if (first) step(want);
  }
  /* The agent's answer, written from the same live figures the panes show. */
  function answer() {
    var j = J, ch = (j.change || {}).h24, m = j.flowWindowMin;
    var d = [esc(j.symbol) + ' trades at <b>' + U(j.priceUsd) + '</b>' + (ch == null ? '' : ', ' + (ch >= 0 ? 'up ' : 'down ') + Math.abs(ch).toFixed(1) + '% in 24 hours') + '.'];
    if (j.holders) d.push(j.holders.toLocaleString('en-US') + ' wallets hold it' + (j.dist ? '; the ten largest have ' + j.dist.top10.toFixed(0) + '% of the supply' : '') + '.');
    d.push('Over the last ' + (m >= 120 ? Math.round(m / 60) + ' hours' : m + ' minutes') + ' there was ' + U(Math.abs(j.netBuyUsd)) + ' more ' + (j.netBuyUsd >= 0 ? 'buying than selling' : 'selling than buying') + '.');
    return d.join(' ');
  }
  function type(el, text, ms, done) {
    if (RM) { el.textContent = text; done(); return; }
    var i = 0; (function next() { el.textContent = text.slice(0, ++i); if (i < text.length) later(ms, next); else later(300, done); })();
  }

  /* Each step plays once when it is first reached; going back shows its finished state. */
  function step(i) {
    want = i; if (i === cur || !J) return; cur = i; rd.dataset.step = i;
    [].forEach.call(document.querySelectorAll('#steps .step'), function (s, k) { s.classList.toggle('on', k === i); s.classList.toggle('past', k < i); if (k === i) s.setAttribute('aria-current', 'step'); else s.removeAttribute('aria-current'); });
    timers.forEach(clearTimeout); timers = [];
    if (i === 0 && !searched) type($('rdQ'), J.symbol, 110, function () { searched = true; rd.classList.add('res'); });
    else { searched = true; $('rdQ').textContent = J.symbol; rd.classList.add('res'); }
    if (i >= 1) rd.classList.add('open');
    if (i < 2 || asked) return;
    var q = 'How is ' + J.symbol + ' doing?', me = $('rdMe'), a = $('rdA'), box = $('rdAsk');
    function sent() { me.textContent = q; me.hidden = false; box.textContent = 'Ask about any token'; }
    function done() { asked = true; sent(); a.innerHTML = answer(); a.hidden = false; }
    if (i > 2) return done();
    me.hidden = a.hidden = true;
    type(box, q, 36, function () { sent(); a.innerHTML = '<span class="thinking"><i></i><i></i><i></i>&nbsp;Reading live data…</span>'; a.hidden = false; later(1000, done); });
  }
  window.How = { fill: fill, step: step };
})();
