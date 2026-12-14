/*
 * Lumyth opening on the hero canvas: the engraved moth draws itself, then flies down onto the desk's mark.
 * 0.0–1.4  the astrolabe ring and the small sun come in
 * 0.4–2.2  the wing outlines are drawn, like a burin on a plate
 * 1.3–2.7  the hatching spreads out from the body; veins, eyespots and antennae follow; the core lights
 * 2.9–3.6  the wings beat once
 * 3.6–4.7  the moth shrinks onto the desk's mark while the desk fades in
 * Shapes match tools/brand.mjs and public/brand/*.svg.
 */
(function () {
  'use strict';
  var UP = 'M206 170C230 122 296 72 350 62c17-3 22 11 14 30-13 31-42 66-82 88-25 13-54 17-76 16Z';
  var LO = 'M206 205c30 1 66 9 80 31 10 16 2 34-14 50-14 14-20 34-18 64 1 12-7 16-13 6-10-20-14-56-22-86-5-22-11-43-13-65Z';
  var VEINS = ['M208 178C250 140 300 96 350 64', 'M208 182C260 160 320 126 362 92', 'M208 186C250 184 300 170 330 150', 'M208 210C240 216 268 226 284 238', 'M208 214C236 236 256 260 270 286', 'M208 218C224 260 236 300 248 348'];
  var EDGE = 'M214 162C240 118 300 76 350 68', ANT = 'M203 164C210 138 222 116 240 100';
  var INK = '220,203,255', CORE = '183,148,255', BG = '#0b0912';
  var MBOX = [26, 50, 348, 324];          // the solid mark's viewBox (see tools/brand.mjs)
  var PIV = [200, 212];                   // moth point that lands on the centre of the mark
  var END = 4.7, TAU = Math.PI * 2;

  function clamp(x) { return Math.min(1, Math.max(0, x)); }
  function prog(t, a, b) { return clamp((t - a) / (b - a)); }
  function smooth(x) { return x * x * (3 - 2 * x); }
  function cubic(x) { return x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; }
  function lerp(a, b, k) { return a + (b - a) * k; }

  // path lengths, for drawing strokes progressively
  var lenOf = (function () {
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    svg.setAttribute('width', 0); svg.setAttribute('height', 0); svg.style.position = 'absolute'; svg.appendChild(p);
    var cache = {};
    return function (d) { if (cache[d]) return cache[d]; document.body.appendChild(svg); p.setAttribute('d', d); cache[d] = p.getTotalLength(); svg.remove(); return cache[d]; };
  })();
  var P = {}; function path(d) { return P[d] || (P[d] = new Path2D(d)); }

  // both halves: the right as drawn, the left mirrored about x = 200
  function halves(ctx, fn) { fn(); ctx.save(); ctx.translate(400, 0); ctx.scale(-1, 1); fn(); ctx.restore(); }

  function strokeProgress(ctx, d, k, width, alpha) {
    if (k <= 0) return;
    var L = lenOf(d); ctx.save(); ctx.setLineDash([L * k, L + 1]); ctx.lineWidth = width; ctx.strokeStyle = 'rgba(' + INK + ',' + alpha + ')'; ctx.stroke(path(d)); ctx.restore();
  }

  // hatching for one half, drawn once into an offscreen layer (unit space 400 x 400 scaled by `s`)
  function hatchLayer(s) {
    var c = document.createElement('canvas'); c.width = c.height = Math.ceil(400 * s);
    var x = c.getContext('2d'); x.scale(s, s);
    function hatch(d, ang, gap, w, op) {
      x.save(); x.clip(path(d)); x.strokeStyle = 'rgba(' + INK + ',' + op + ')'; x.lineWidth = w; x.beginPath();
      var r = ang * Math.PI / 180, dx = Math.cos(r), dy = Math.sin(r), nx = -dy, ny = dx;
      for (var t = -420; t <= 420; t += gap) { var cx = 200 + nx * t, cy = 200 + ny * t; x.moveTo(cx - dx * 420, cy - dy * 420); x.lineTo(cx + dx * 420, cy + dy * 420); }
      x.stroke(); x.restore();
    }
    halves(x, function () {
      x.fillStyle = BG; x.fill(path(UP)); x.fill(path(LO));
      hatch(UP, -32, 4.2, 0.6, 0.55); hatch(LO, -32, 3.6, 0.6, 0.6); hatch(LO, 38, 4.4, 0.55, 0.45);
      x.save(); x.clip(path(UP)); x.lineWidth = 7; x.strokeStyle = 'rgba(' + INK + ',.85)'; x.stroke(path(EDGE)); x.restore();
    });
    return c;
  }

  function details(ctx, a) {
    if (a <= 0) return;
    ctx.save(); ctx.globalAlpha = a;
    halves(ctx, function () {
      ctx.lineWidth = 1.1; ctx.strokeStyle = 'rgb(' + INK + ')'; VEINS.forEach(function (d) { ctx.stroke(path(d)); });
      [[296, 118, 15], [258, 248, 9]].forEach(function (e) {
        ctx.fillStyle = BG; ctx.beginPath(); ctx.arc(e[0], e[1], e[2] + 3, 0, TAU); ctx.fill();
        ctx.lineWidth = 1.4; ctx.beginPath(); ctx.arc(e[0], e[1], e[2], 0, TAU); ctx.stroke();
        ctx.lineWidth = 0.9; ctx.beginPath(); ctx.arc(e[0], e[1], e[2] * .62, 0, TAU); ctx.stroke();
        ctx.fillStyle = 'rgb(' + INK + ')'; ctx.beginPath(); ctx.arc(e[0] + 1, e[1] - 1, e[2] * .3, 0, TAU); ctx.fill();
      });
      ctx.lineWidth = 1.3; ctx.stroke(path(ANT));
      ctx.lineWidth = 0.7; ctx.beginPath();
      for (var i = 1; i < 26; i++) { // barbs along the antenna
        var t = i / 26, u = 1 - t, px = u * u * u * 203 + 3 * u * u * t * 210 + 3 * u * t * t * 222 + t * t * t * 240, py = u * u * u * 164 + 3 * u * u * t * 138 + 3 * u * t * t * 116 + t * t * t * 100;
        var t2 = t + 0.004, u2 = 1 - t2, qx = u2 * u2 * u2 * 203 + 3 * u2 * u2 * t2 * 210 + 3 * u2 * t2 * t2 * 222 + t2 * t2 * t2 * 240, qy = u2 * u2 * u2 * 164 + 3 * u2 * u2 * t2 * 138 + 3 * u2 * t2 * t2 * 116 + t2 * t2 * t2 * 100;
        var tx = qx - px, ty = qy - py, m = Math.hypot(tx, ty) || 1, l = 4.5 * u + 1.2;
        ctx.moveTo(px, py); ctx.lineTo(px + ty / m * l, py - tx / m * l);
      }
      ctx.stroke();
    });
    ctx.restore();
  }

  function body(ctx, a, glow) {
    if (a <= 0) return;
    ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = 'rgb(' + INK + ')';
    ctx.lineWidth = 1.4; ctx.strokeStyle = 'rgb(' + CORE + ')'; ctx.beginPath(); ctx.moveTo(200, 150); ctx.lineTo(200, 300); ctx.stroke();
    ctx.strokeStyle = 'rgb(' + INK + ')'; ctx.fillStyle = BG;
    ctx.lineWidth = 1.3; ctx.beginPath(); ctx.ellipse(200, 176, 9.5, 15, 0, 0, TAU); ctx.fill(); ctx.stroke();
    for (var n = 0; n < 8; n++) { ctx.lineWidth = 1.1; ctx.beginPath(); ctx.ellipse(200, 198 + n * 10, 8.5 - n * .75, 5.4, 0, 0, TAU); ctx.fill(); ctx.stroke(); }
    ctx.beginPath(); ctx.arc(200, 160, 5.5, 0, TAU); ctx.fill(); ctx.stroke();
    if (glow > 0) {
      var g = ctx.createRadialGradient(200, 222, 0, 200, 222, 60);
      g.addColorStop(0, 'rgba(' + CORE + ',' + (0.5 * glow) + ')'); g.addColorStop(1, 'rgba(' + CORE + ',0)');
      ctx.fillStyle = g; ctx.fillRect(140, 160, 120, 124);
      ctx.fillStyle = 'rgba(' + CORE + ',' + glow + ')'; ctx.beginPath(); ctx.roundRect ? ctx.roundRect(196.5, 206, 7, 34, 2) : ctx.rect(196.5, 206, 7, 34); ctx.fill();
    }
    ctx.restore();
  }

  function ring(ctx, k, a, spin) {
    if (a <= 0 || k <= 0) return;
    ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = 'rgb(' + INK + ')';
    ctx.translate(200, 200); ctx.rotate(spin); ctx.translate(-200, -200);
    var start = -Math.PI / 2, endA = start + TAU * k;
    ctx.lineWidth = 1.4; ctx.beginPath(); ctx.arc(200, 200, 190, start, endA); ctx.stroke();
    ctx.lineWidth = 0.6; ctx.beginPath(); ctx.arc(200, 200, 184, start, endA); ctx.stroke();
    ctx.globalAlpha = a * .6; ctx.lineWidth = .8; ctx.beginPath(); ctx.arc(200, 200, 146, start, start + TAU * smooth(k)); ctx.stroke();
    ctx.globalAlpha = a; ctx.beginPath();
    var n = Math.floor(120 * k);
    for (var i = 0; i < n; i++) { var g = i * 3 * Math.PI / 180 + start, r2 = i % 10 === 0 ? 172 : 179; ctx.moveTo(200 + Math.cos(g) * 184, 200 + Math.sin(g) * 184); ctx.lineTo(200 + Math.cos(g) * r2, 200 + Math.sin(g) * r2); }
    ctx.lineWidth = .55; ctx.stroke();
    ctx.restore();
  }

  function sun(ctx, a, t) {
    if (a <= 0) return;
    ctx.save(); ctx.globalAlpha = a;
    var pulse = 0.85 + 0.15 * Math.sin(t * 2.2);
    var g = ctx.createRadialGradient(200, 78, 0, 200, 78, 40 * pulse); g.addColorStop(0, 'rgba(' + CORE + ',.6)'); g.addColorStop(1, 'rgba(' + CORE + ',0)');
    ctx.fillStyle = g; ctx.fillRect(150, 28, 100, 100);
    ctx.strokeStyle = 'rgb(' + CORE + ')'; ctx.lineWidth = .8; ctx.beginPath();
    for (var k = 0; k < 24; k++) { var r = k * 15 * Math.PI / 180 + t * 0.15, rb = k % 2 ? 15 : 21; ctx.moveTo(200 + Math.cos(r) * 8, 78 + Math.sin(r) * 8); ctx.lineTo(200 + Math.cos(r) * rb, 78 + Math.sin(r) * rb); }
    ctx.stroke(); ctx.fillStyle = 'rgb(' + CORE + ')'; ctx.beginPath(); ctx.arc(200, 78, 5, 0, TAU); ctx.fill();
    ctx.restore();
  }

  // the solid moth, as on the desk's mark
  function solid(ctx, a) {
    if (a <= 0) return;
    ctx.save(); ctx.globalAlpha = a; ctx.fillStyle = '#ece9f4';
    halves(ctx, function () { ctx.fill(path(UP)); ctx.globalAlpha = a * .7; ctx.fill(path(LO)); ctx.globalAlpha = a; });
    ctx.fillStyle = 'rgb(' + CORE + ')'; ctx.beginPath(); ctx.roundRect ? ctx.roundRect(193, 160, 14, 124, 7) : ctx.rect(193, 160, 14, 124); ctx.fill();
    ctx.strokeStyle = 'rgb(' + CORE + ')'; ctx.lineWidth = 7; ctx.lineCap = 'round';
    ctx.stroke(path('M197 164C190 138 178 116 160 102')); ctx.stroke(path('M203 164C210 138 222 116 240 102'));
    ctx.restore();
  }

  var plan = null, layer = null, layerScale = 0;
  function measure(cv, mark) {
    var cr = cv.getBoundingClientRect(), mr = mark ? mark.getBoundingClientRect() : null;
    plan = { mark: mr && mr.width > 2 ? { s: mr.width / MBOX[2], x: mr.left - cr.left + (PIV[0] - MBOX[0]) * (mr.width / MBOX[2]), y: mr.top - cr.top + (PIV[1] - MBOX[1]) * (mr.height / MBOX[3]) } : null };
  }

  function draw(cv, desk, mark, t) {
    var dpr = Math.min(2, window.devicePixelRatio || 1), W = cv.clientWidth, H = cv.clientHeight;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); plan = null; }
    var ctx = cv.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    var show = smooth(prog(t, END - 0.5, END + 0.35));
    if (show >= 1) return { show: 1, done: true };
    if (!plan && t > 3.2) measure(cv, mark);

    var base = Math.min(H * 0.82, W * 0.86) / 400;
    if (!layer || Math.abs(layerScale - base * dpr) > 0.01) { layerScale = base * dpr; layer = hatchLayer(layerScale); }

    // the room light, fading as the desk arrives
    var room = 1 - smooth(prog(t, 3.6, END));
    var g = ctx.createRadialGradient(W / 2, H * .48, 0, W / 2, H * .48, Math.max(W, H) * .6);
    g.addColorStop(0, 'rgba(70,45,120,' + (0.34 * room * smooth(prog(t, 0, .8))) + ')'); g.addColorStop(1, 'rgba(11,9,18,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);

    // where the moth sits: centre of the screen, then down onto the mark
    var fly = cubic(prog(t, 3.6, END - 0.15)), sc = base, cx = W / 2, cy = H * .5;
    if (plan && plan.mark) { sc = lerp(base, plan.mark.s, fly); cx = lerp(cx, plan.mark.x, fly); cy = lerp(cy, plan.mark.y, fly); }
    var flap = prog(t, 2.9, 3.6), fx = flap > 0 && flap < 1 ? 1 - 0.42 * Math.sin(Math.PI * smooth(flap)) : 1;

    ctx.save(); ctx.translate(cx, cy); ctx.scale(sc, sc); ctx.translate(-PIV[0], -PIV[1]);
    var frame = 1 - smooth(prog(t, 3.5, 4.1)); // ring and sun leave first
    ring(ctx, smooth(prog(t, 0, 1.4)), frame * 0.9, -0.5 + 0.5 * smooth(prog(t, 0, 3.6)));
    sun(ctx, smooth(prog(t, 0.3, 1.0)) * frame, t);

    // wings: flap is a squeeze across, about the body
    ctx.save(); ctx.translate(200, 0); ctx.scale(fx, 1); ctx.translate(-200, 0);
    var engr = 1 - smooth(prog(fly, 0.35, 0.8)); // the engraving gives way to the solid mark as it shrinks
    var hk = smooth(prog(t, 1.3, 2.7));
    if (hk > 0 && engr > 0) { // hatching spreads out from the body
      ctx.save(); ctx.beginPath(); ctx.arc(200, 212, 20 + hk * 200, 0, TAU); ctx.clip();
      ctx.globalAlpha = engr * smooth(prog(t, 1.3, 1.8)); ctx.drawImage(layer, 0, 0, 400, 400); ctx.restore();
    }
    if (engr > 0) {
      var ok = smooth(prog(t, 0.4, 2.2)), oa = engr;
      halves(ctx, function () { strokeProgress(ctx, UP, ok, 1.6, oa); strokeProgress(ctx, LO, smooth(prog(t, 0.7, 2.3)), 1.6, oa); });
      details(ctx, smooth(prog(t, 2.0, 2.7)) * engr);
    }
    solid(ctx, 1 - engr);
    ctx.restore();
    body(ctx, smooth(prog(t, 1.9, 2.6)) * engr, smooth(prog(t, 2.4, 2.9)));
    ctx.restore();
    return { show: show, done: false };
  }

  window.Moth = { draw: draw, END: END, remeasure: function () { plan = null; } };
})();
