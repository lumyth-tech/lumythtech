/* Lumyth landing: theme, hero opening, scroll scenes, FAQ, reveals. */
(function () {
  'use strict';
  var $ = function (s) { return document.querySelector(s); };
  var RM = matchMedia('(prefers-reduced-motion: reduce)').matches;
  function clamp(x) { return Math.min(1, Math.max(0, x)); }
  function smooth(x) { x = clamp(x); return x * x * (3 - 2 * x); }
  function mix(a, b, k) { return a.map(function (v, i) { return Math.round(v + (b[i] - v) * k); }); }
  function rgb(c) { return 'rgb(' + c.join(',') + ')'; }

  Crystal.drawMarks();

  /* ---------- theme ---------- */
  $('#themeBtn').addEventListener('click', function () {
    var h = document.documentElement, next = h.dataset.theme === 'light' ? 'dark' : 'light';
    h.dataset.theme = next; try { localStorage.setItem('amx-theme', next); } catch (e) {}
  });

  /* ---------- tape ---------- */
  var TAPE = ['Live Robinhood Chain data · prices straight from Uniswap', 'Ask the agent about any token', 'Swaps signed in your own wallet · Lumyth never holds your keys', 'Holders · KOL activity · flow · recent trades', 'Unlimited workspaces saved to your account', 'No Lumyth fee on swaps · you pay pool fee and gas'];
  var tapeHtml = TAPE.map(function (t) { return '<em>✦</em> ' + t + '     '; }).join('');
  $('#tape').innerHTML = '<span>' + tapeHtml + '</span><span>' + tapeHtml + '</span>';

  /* ---------- hero opening ---------- */
  var cv = $('#introCanvas'), desk = $('#desk'), head = $('#heroHead'), hint = $('#hint'), mark = $('#deskMark');
  function reveal(show) { desk.style.opacity = show; head.style.opacity = show; if (show > 0.9) Desk.play(); }
  // The opening plays once per visit; links that point into the page skip it too.
  var seen = RM || location.hash.length > 1 || location.pathname === '/signup'; try { seen = seen || !!sessionStorage.getItem('lum-intro'); sessionStorage.setItem('lum-intro', '1'); } catch (e) {}
  if (seen) { cv.style.display = 'none'; hint.style.display = 'none'; reveal(1); }
  else {
    var t0 = 0, last = 0, wall = 0, skip = false;
    // any scroll, tap or key skips the opening straight to the desk
    ['wheel', 'touchstart', 'keydown', 'pointerdown'].forEach(function (ev) { addEventListener(ev, function () { skip = true; }, { once: true, passive: true }); });
    var loop = function (now) {
      if (!t0) { t0 = now; wall = now; }
      /* a very late frame (tab in the background) holds the opening instead of skipping ahead; a slow device still
         advances at least 60 ms a frame, and after 10 s of wall time the desk is shown whatever happened */
      if (last && now - last > 120) t0 += now - last - 60;
      last = now;
      var t = (now - t0) / 1000 * 1.4; if (skip || now - wall > 5000) t = Math.max(t, Moth.END + 1);
      var r = Moth.draw(cv, desk, mark, t);
      reveal(r.show); hint.style.opacity = 1 - smooth((t - 3.2) / 0.5);
      if (r.done) { cv.style.display = 'none'; hint.style.display = 'none'; return; }
      requestAnimationFrame(loop);
    };
    var go = function () { setTimeout(function () { requestAnimationFrame(loop); }, 250); };
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(go); else go();
  }

  /* ---------- statement words ---------- */
  var W1 = 'The human became the bottleneck.'.split(' '), W2 = 'A faster terminal was never the solution.'.split(' ');
  $('#statement').innerHTML = '<div>' + W1.map(function (w) { return '<span class="w">' + w + '</span>'; }).join('') + '<br>' + W2.map(function (w) { return '<span class="w g">' + w + '</span>'; }).join('') + '</div>';
  var words = [].slice.call(document.querySelectorAll('#statement .w'));

  /* ---------- ASCII: the old screen, piling up then dissolving from the edges ---------- */
  var asciiEl = $('#ascii'), AG = null, AK = '', CW = 7.2;
  (function () { var m = document.createElement('span'); m.style.cssText = "font:12px 'Geist Mono',monospace;position:absolute;visibility:hidden;white-space:pre"; m.textContent = '0'.repeat(100); document.body.appendChild(m); CW = m.getBoundingClientRect().width / 100 || 7.2; m.remove(); })();
  function buildAscii(cols, rows) {
    var s = 29, r = function () { return (s = (s * 16807) % 2147483647) / 2147483647; };
    var N = cols * rows, ch = new Array(N).fill(' '), box = new Array(N).fill(-1), th = new Array(N);
    function put(x, y, c, b) { if (x < 0 || y < 0 || x >= cols || y >= rows) return; var i = y * cols + x; ch[i] = c; box[i] = b; }
    function text(x, y, t, b, max) { for (var j = 0; j < t.length && j < max; j++) put(x + j, y, t[j], b); }
    function rep(src) { var o = ''; while (o.length < cols) o += src; return o; }
    text(0, 0, rep('[Buy] [Sell] [Close all] [Layout] [+ Panel] [Indicators] [Draw] [Alerts] [Export] [Settings] [?] '), 0, cols);
    text(0, 2, rep('[ ETH/USD ][ PONS ][ AMC ][ Tab 4 ][ Tab 5 ][ Tab 6 ][ Tab 7 ][+] '), 1, cols);
    var queue = [[0, 4, cols, rows - 4]], out = [];
    while (queue.length) {
      var q = queue.shift(), x = q[0], y = q[1], w = q[2], h = q[3], canV = w >= 36, canH = h >= 11;
      if ((canV || canH) && out.length + queue.length < 24) {
        if (canV && (!canH || r() < w / (w + h * 2.4))) { var c = Math.round(w * (0.35 + r() * 0.3)); queue.push([x, y, c, h], [x + c, y, w - c, h]); }
        else { var c2 = Math.round(h * (0.35 + r() * 0.3)); queue.push([x, y, w, c2], [x, y + c2, w, h - c2]); }
      } else out.push(q);
    }
    var names = ['Chart', 'Holders', 'Watchlist', 'Screener', 'Positions', 'Orders', 'News', 'Indicators', 'Flow', 'Trades', 'Scanner', 'Notes', 'Calendar', 'Layouts', 'Filters', 'Chart 2', 'Chart 3', 'Wallets', 'History', 'Alerts', 'Chat', 'Chart 4', 'Heatmap', 'Feeds'];
    var fills = ['......  ....  ......  ...  ', '[ ] [ ] [ ] [ ] ', '----  ----  ------  --  ', '||| || |||| | ||| ', ':::: ::  :::::: :: '], live = [];
    out.sort(function () { return r() - 0.5; }).forEach(function (q, n) {
      var x = q[0], y = q[1], W = q[2] - 1, H = q[3] - 1, b = n + 2; if (W < 6 || H < 3) return;
      for (var i = 0; i < W; i++) { put(x + i, y, '-', b); put(x + i, y + H - 1, '-', b); }
      for (var j = 0; j < H; j++) { put(x, y + j, '|', b); put(x + W - 1, y + j, '|', b); }
      put(x, y, '+', b); put(x + W - 1, y, '+', b); put(x, y + H - 1, '+', b); put(x + W - 1, y + H - 1, '+', b);
      text(x + 2, y, ' ' + names[n % names.length] + ' ', b, W - 10); text(x + W - 8, y, '[_][x]', b, 6);
      var fi = Math.floor(r() * fills.length), f = fills[fi], off = Math.floor(r() * 6);
      live.push({ x: x + 2, y: y + 1, w: W - 4, h: H - 2, fi: fi, ph: r() * 100, b: b });
      for (j = 1; j < H - 1; j++) if (r() < 0.75) text(x + 2, y + j, (f + f + f + f + f).slice(off + j % 3, off + j % 3 + W - 4), b, W - 4);
    });
    for (var yy = 0; yy < rows; yy++) for (var xx = 0; xx < cols; xx++) { var dx = Math.abs(xx / cols - 0.5) * 2, dy = Math.abs(yy / rows - 0.5) * 2; th[yy * cols + xx] = 0.5 * r() + 0.5 * (1 - Math.max(dx, dy)); }
    return { ch: ch, box: box, th: th, live: live, n: out.length + 2 };
  }
  var GL = [['.', ' ', ':', ' '], ['[', ' ', ']', ' '], ['-', '-', '=', ' '], ['|', ' ', '|', ':'], [':', ' ', '.', ' ']];
  var asciiAt = 0;
  function ascii(pre, p) {
    if (p > 0.54) { if (asciiEl.textContent) asciiEl.textContent = ''; return; }
    var t = performance.now(); if (t - asciiAt < 45) return; asciiAt = t; // 20 updates a second are plenty for text
    var cols = Math.max(20, Math.floor(asciiEl.clientWidth / CW)), rows = Math.max(8, Math.floor(asciiEl.clientHeight / 14)), key = cols + 'x' + rows;
    if (AK !== key) { AK = key; AG = buildAscii(cols, rows); }
    var g = AG, k = Math.round(clamp(pre) * g.n), d = clamp((p - 0.12) / 0.4), fr = Math.floor(performance.now() / 120), o = '';
    g.live.forEach(function (L) {
      if (L.b >= k) return; var gl = GL[L.fi];
      for (var j = 0; j < L.h; j++) for (var i = 0; i < L.w; i++) {
        var v = Math.sin((i * .9 + j * 1.7 + L.ph) * .8 + fr * .35 + Math.sin((i + fr) * .21)), idx = (L.y + j) * cols + L.x + i;
        var c = L.fi === 1 ? ((i + fr) % 4 === 0 ? '[' : (i + fr) % 4 === 2 ? ']' : ' ') : (v > .55 ? gl[0] : v > .1 ? gl[2] : v < -.7 ? gl[3] : ' ');
        if (g.box[idx] === L.b) g.ch[idx] = c;
      }
    });
    for (var y = 0; y < rows; y++) { for (var x = 0; x < cols; x++) { var i2 = y * cols + x, b = g.box[i2]; o += b >= 0 && b < k && g.th[i2] >= d ? g.ch[i2] : ' '; } o += '\n'; }
    asciiEl.textContent = o;
  }

  /* ---------- how: one step per quarter of the scroll; how.js plays it ---------- */
  var howEl = $('#how');
  function how(p) { if (!RM) How.step(Math.min(3, Math.floor(p * 4))); }
  [].forEach.call(document.querySelectorAll('#steps .step'), function (b, i) {
    b.addEventListener('click', function () {
      if (RM) return How.step(i);
      var travel = howEl.offsetHeight - innerHeight; scrollTo({ top: howEl.getBoundingClientRect().top + scrollY + travel * (i + 0.4) / 4, behavior: 'smooth' });
    });
  });

  /* ---------- who ---------- */
  var DARK = { bg: [11, 9, 18], t1: [236, 233, 244], t2: [155, 148, 174], t3: [95, 88, 122] }, ROOM = { bg: [235, 230, 244], t1: [22, 17, 32], t2: [93, 86, 112], t3: [140, 132, 160] };
  var whoPin = $('#whoPin'), vtrack = $('#vtrack'), vstage = $('#vstage'), vals = [].slice.call(vtrack.children);
  function who(pre, p) {
    var k = smooth((pre - 0.35) / 0.5) * (1 - smooth((p - 0.8) / 0.2));
    whoPin.style.background = rgb(mix(DARK.bg, ROOM.bg, k));
    ['t1', 't2', 't3'].forEach(function (t) { whoPin.style.setProperty('--' + t, rgb(mix(DARK[t], ROOM[t], k))); });
    whoPin.style.setProperty('--line2', k > .5 ? '#c9bfdc' : '#352d4a'); whoPin.style.setProperty('--soft', k > .5 ? 'rgba(80,60,120,.18)' : 'rgba(140,124,180,.18)');
    var n = vals.length, q = clamp((p - 0.06) / 0.72), f = q * (n - 1), i = Math.min(n - 1, Math.floor(f)), t = f - i, e = t < .5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    var y0 = vals[i].offsetTop, y1 = vals[Math.min(n - 1, i + 1)].offsetTop, y = y0 + (y1 - y0) * e, H = vstage.clientHeight, anchor = Math.max(0, (H - vals[i].offsetHeight) * 0.42);
    vtrack.style.transform = 'translateY(' + (anchor - y).toFixed(1) + 'px)';
    vals.forEach(function (b, j) { b.style.opacity = j === i ? (1 - e * .85).toFixed(3) : j === i + 1 ? (.15 + e * .85).toFixed(3) : '.15'; });
  }

  /* ---------- access: the emblem turns into place ---------- */
  var emblem = $('#closeEmblem'), closeCopy = $('#closeCopy');
  function access(pre, p) {
    var k = RM ? 1 : smooth((pre - 0.3) / 0.6), e = 1 - k;
    emblem.style.transform = 'scale(' + (0.72 + 0.28 * k).toFixed(3) + ') rotate(' + (-24 * e).toFixed(1) + 'deg)';
    emblem.style.opacity = (0.15 + 0.85 * k).toFixed(2);
    if (k > 0.6) closeCopy.classList.add('on');
  }

  /* ---------- scene engine ---------- */
  var scenes = [].slice.call(document.querySelectorAll('[data-scene]'));
  function layout() {
    scenes.forEach(function (el) { el.style.height = RM ? 'auto' : (+el.dataset.h) + 'vh'; var pin = el.querySelector('.pin'); if (RM) { pin.style.position = 'relative'; pin.style.minHeight = '100vh'; } });
    AK = ''; tick();
  }
  var nav = $('#nav');
  function tick() {
    nav.classList.toggle('on', scrollY > 40);
    var vh = innerHeight;
    scenes.forEach(function (el) {
      var r = el.getBoundingClientRect(); if (r.bottom < -vh || r.top > vh * 1.5) return;
      var pin = el.querySelector('.pin'), travel = el.offsetHeight - pin.offsetHeight;
      var p = RM ? 1 : travel > 0 ? clamp(-r.top / travel) : 1, pre = RM ? 1 : clamp((vh - r.top) / vh), k = el.dataset.scene;
      if (k === 'against') {
        ascii(pre, p);
        words.forEach(function (w, i) { w.classList.toggle('on', p > 0.4 + i * 0.022); });
      } else if (k === 'how') { if (r.top < vh * 0.6) how(p); }
      else if (k === 'who') who(pre, p);
      else if (k === 'access') access(pre, p);
    });
  }
  var raf = 0; addEventListener('scroll', function () { if (!raf) raf = requestAnimationFrame(function () { raf = 0; tick(); }); }, { passive: true });
  // Phones fire resize whenever the address bar slides in or out; only a new width changes the layout there.
  var lastW = innerWidth; addEventListener('resize', function () { if (innerWidth === lastW && matchMedia('(pointer: coarse)').matches) return; lastW = innerWidth; Moth.remeasure(); layout(); });
  // The ASCII fills keep moving while that section is on screen.
  var asciiOn = false;
  new IntersectionObserver(function (es) { asciiOn = es[es.length - 1].isIntersecting; }).observe($('#against'));
  setInterval(function () { if (asciiOn && !RM && !document.hidden) tick(); }, 140);
  layout();

  /* ---------- FAQ ---------- */
  var FAQ = [
    ['What do I get when I sign up?', 'The live desk: price, live trades, holders and KOL activity for any token, unlimited workspaces saved to your account, the agent, and swaps from your own wallet on Robinhood Chain. Sign up with your email and set a password from the link we send.'],
    ['Does Lumyth trade without me?', 'No. Lumyth prepares a swap when you ask for one, and you sign it in your own wallet. The agent answers questions; it cannot trade.'],
    ['Who holds my wallet?', 'You do. Lumyth is non-custodial: it never sees your private key and cannot move your funds.'],
    ['Is this advice?', 'No. Lumyth shows data and answers questions about it. It does not recommend trades and it does not promise returns.'],
    ['Which markets are live?', 'Robinhood Chain. Tokens on a Pons curve or with a Uniswap v3 or v4 pool can be swapped, and any token there can be researched.'],
    ['Does Lumyth charge a fee?', 'Signing up is free and Lumyth adds no fee to swaps. You pay the pool fee and network gas.'],
    ['Is there a Lumyth token?', 'Yes: $LUMYTH on Robinhood Chain. The only official contract is <span class="mono" style="word-break:break-all">0xca51d86eb6e3df28C9f8cD01B9793Bb737A9E031</span>. Any other contract using the name is not ours. News comes only from <a href="https://x.com/lumythtech" target="_blank" rel="noopener" style="text-decoration:underline">@lumythtech</a>.']
  ];
  var list = $('#faqList');
  list.innerHTML = FAQ.map(function (f, i) {
    return '<div class="qa' + (i === 0 ? ' open' : '') + '" data-rv="' + (i + 1) + '"><button aria-expanded="' + (i === 0) + '"><span class="n">' + String(i + 1).padStart(2, '0') + '</span><span>' + f[0] + '</span><span class="sg">' + (i === 0 ? '−' : '+') + '</span></button><div class="ans"><div><p>' + f[1] + '</p></div></div></div>';
  }).join('');
  list.addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return; var qa = b.parentNode, open = !qa.classList.contains('open');
    [].forEach.call(list.children, function (q) { q.classList.remove('open'); q.querySelector('.sg').textContent = '+'; q.querySelector('button').setAttribute('aria-expanded', 'false'); });
    if (open) { qa.classList.add('open'); qa.querySelector('.sg').textContent = '−'; b.setAttribute('aria-expanded', 'true'); }
  });

  /* ---------- reveals ---------- */
  var io = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) { e.target.style.opacity = 1; e.target.style.transform = 'none'; io.unobserve(e.target); } }); }, { threshold: 0.12 });
  document.querySelectorAll('[data-rv]').forEach(function (el) { if (RM) { el.style.opacity = 1; el.style.transform = 'none'; return; } el.style.transitionDelay = (+el.dataset.rv || 0) * 90 + 'ms'; io.observe(el); });

  /* ---------- CTA + form ---------- */
  // Signed-in members see "Account" instead of "Sign in".
  fetch('/api/account/session').then(function (r) { return r.ok ? r.json() : null; }).then(function (m) {
    if (!m || !m.signedIn) return;
    var a = $('#navAcct'); if (a) { a.textContent = 'Open desk'; a.href = '/app'; }
    if (m.role === 'member') document.querySelectorAll('footer a[href="/signin"]').forEach(function (l) { l.textContent = 'Account'; l.href = '/account'; });
    document.querySelectorAll('[data-go]').forEach(function (l) { l.removeAttribute('data-go'); l.removeAttribute('data-to'); l.href = '/app'; l.textContent = l.classList.contains('btn') ? 'Open live desk' : 'open live desk →'; });
    var f = $('#form'); if (f) { f.innerHTML = '<span class="ok">✦ Signed in' + (m.email ? ' as ' + String(m.email).replace(/[<>&"]/g, '') : ' as the desk owner') + '</span><a class="btn lg" href="/app">Open live desk</a>'; f.classList.add('done'); }
  }).catch(function () {});
  $('#form').addEventListener('submit', function (e) {
    e.preventDefault();
    var f = this, input = f.querySelector('input'), btn = f.querySelector('button'), msg = f.querySelector('.err');
    if (!msg) { msg = document.createElement('div'); msg.className = 'err'; f.after(msg); }
    msg.textContent = ''; btn.disabled = true;
    fetch('/api/public/signup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: input.value }) })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || 'Sign-up failed'); return j; }); })
      .then(function (j) { msg.remove(); f.innerHTML = '<span class="ok">✦ ' + (j.already ? 'You are already signed up. <a href="/signin" style="text-decoration:underline">Sign in</a>' : 'Signed up. Check ' + input.value.replace(/[<>&"]/g, '') + ' for a link to set your password.') + '</span>' +
        '<a class="btn lg" href="/signin" style="margin-left:12px">Sign in</a>'; f.classList.add('done'); })
      .catch(function (err) { msg.textContent = err.message; btn.disabled = false; input.focus(); });
  });
})();
