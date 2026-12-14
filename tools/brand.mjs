// Generates the Lumyth brand files in public/brand/ (and public/favicon.svg) as static SVG.
// Run: node tools/brand.mjs
// The engraved emblem is drawn here once, so the files need no script to render.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'public', 'brand');
fs.mkdirSync(OUT, { recursive: true });

const UP = 'M206 170C230 122 296 72 350 62c17-3 22 11 14 30-13 31-42 66-82 88-25 13-54 17-76 16Z';
const LO = 'M206 205c30 1 66 9 80 31 10 16 2 34-14 50-14 14-20 34-18 64 1 12-7 16-13 6-10-20-14-56-22-86-5-22-11-43-13-65Z';
const f = n => +n.toFixed(2);
const attrs = a => Object.entries(a).map(([k, v]) => `${k}="${v}"`).join(' ');
const tag = (t, a, inner) => inner == null ? `<${t} ${attrs(a)}/>` : `<${t} ${attrs(a)}>${inner}</${t}>`;

function hatch(clip, angle, gap, w, op) {
  const r = angle * Math.PI / 180, dx = Math.cos(r), dy = Math.sin(r), nx = -dy, ny = dx;
  let d = '';
  for (let t = -420; t <= 420; t += gap) {
    const cx = 200 + nx * t, cy = 200 + ny * t;
    d += `M${f(cx - dx * 420)} ${f(cy - dy * 420)}L${f(cx + dx * 420)} ${f(cy + dy * 420)}`;
  }
  return tag('path', { d, 'clip-path': `url(#${clip})`, fill: 'none', stroke: 'currentColor', 'stroke-width': w, opacity: op });
}

// point on the cubic antenna curve M203 164 C210 138 222 116 240 100
function bez(t) {
  const p = [[203, 164], [210, 138], [222, 116], [240, 100]], u = 1 - t;
  return [0, 1].map(i => u * u * u * p[0][i] + 3 * u * u * t * p[1][i] + 3 * u * t * t * p[2][i] + t * t * t * p[3][i]);
}

function half(bg) {
  let s = '';
  s += tag('path', { d: UP, fill: bg, stroke: 'currentColor', 'stroke-width': 1.6 });
  s += tag('path', { d: LO, fill: bg, stroke: 'currentColor', 'stroke-width': 1.6 });
  s += hatch('cUp', -32, 4.2, 0.6, 0.55) + hatch('cLo', -32, 3.6, 0.6, 0.6) + hatch('cLo', 38, 4.4, 0.55, 0.45);
  s += tag('path', { d: 'M214 162C240 118 300 76 350 68', 'clip-path': 'url(#cUp)', fill: 'none', stroke: 'currentColor', 'stroke-width': 7, opacity: 0.85 });
  s += tag('path', { d: ['M208 178C250 140 300 96 350 64', 'M208 182C260 160 320 126 362 92', 'M208 186C250 184 300 170 330 150', 'M208 210C240 216 268 226 284 238', 'M208 214C236 236 256 260 270 286', 'M208 218C224 260 236 300 248 348'].join(''), fill: 'none', stroke: 'currentColor', 'stroke-width': 1.1 });
  for (const [x, y, r] of [[296, 118, 15], [258, 248, 9]]) {
    s += tag('circle', { cx: x, cy: y, r: r + 3, fill: bg });
    s += tag('circle', { cx: x, cy: y, r, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.4 });
    s += tag('circle', { cx: x, cy: y, r: f(r * 0.62), fill: 'none', stroke: 'currentColor', 'stroke-width': 0.9 });
    s += tag('circle', { cx: x + 1, cy: y - 1, r: f(r * 0.3), fill: 'currentColor' });
  }
  s += tag('path', { d: 'M203 164C210 138 222 116 240 100', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.3 });
  let barbs = '';
  for (let i = 1; i < 26; i++) {
    const t = i / 26, a = bez(t), b = bez(t + 0.004), tx = b[0] - a[0], ty = b[1] - a[1], m = Math.hypot(tx, ty) || 1, len = 4.5 * (1 - t) + 1.2;
    barbs += `M${f(a[0])} ${f(a[1])}l${f((ty / m) * len)} ${f(-(tx / m) * len)}`;
  }
  s += tag('path', { d: barbs, fill: 'none', stroke: 'currentColor', 'stroke-width': 0.7 });
  return s;
}

function emblem({ ink, bg, accent, glow, transparent }) {
  let s = '';
  if (!transparent) s += tag('rect', { width: 400, height: 400, fill: bg });
  let ring = tag('circle', { cx: 200, cy: 200, r: 190, 'stroke-width': 1.4 }) + tag('circle', { cx: 200, cy: 200, r: 184, 'stroke-width': 0.6 }) + tag('circle', { cx: 200, cy: 200, r: 146, 'stroke-width': 0.8, opacity: 0.6 });
  let minor = '', major = '';
  for (let i = 0; i < 120; i++) {
    const a = i * 3 * Math.PI / 180, r2 = i % 10 === 0 ? 172 : 179, seg = `M${f(200 + Math.cos(a) * 184)} ${f(200 + Math.sin(a) * 184)}L${f(200 + Math.cos(a) * r2)} ${f(200 + Math.sin(a) * r2)}`;
    if (i % 10 === 0) major += seg; else minor += seg;
  }
  ring += tag('path', { d: minor, 'stroke-width': 0.5 }) + tag('path', { d: major, 'stroke-width': 1 });
  s += tag('g', { fill: 'none', stroke: 'currentColor' }, ring);
  const stars = [[92, 150], [118, 112], [150, 96], [300, 300], [326, 262], [116, 300], [92, 262]];
  let con = [[0, 1], [1, 2], [3, 4], [5, 6]].map(([a, b]) => tag('line', { x1: stars[a][0], y1: stars[a][1], x2: stars[b][0], y2: stars[b][1], 'stroke-width': 0.5, 'stroke-dasharray': '1.5 3' })).join('');
  con += stars.map(([x, y]) => tag('circle', { cx: x, cy: y, r: 1.4 })).join('');
  s += tag('g', { stroke: 'currentColor', fill: 'currentColor', opacity: 0.35 }, con);
  if (glow) s += tag('circle', { cx: 200, cy: 78, r: 34, fill: 'url(#halo)' });
  let rays = '';
  for (let k = 0; k < 24; k++) {
    const a = k * 15 * Math.PI / 180, rb = k % 2 ? 15 : 21;
    rays += `M${f(200 + Math.cos(a) * 8)} ${f(78 + Math.sin(a) * 8)}L${f(200 + Math.cos(a) * rb)} ${f(78 + Math.sin(a) * rb)}`;
  }
  s += tag('path', { d: rays, fill: 'none', stroke: accent, 'stroke-width': 0.8 }) + tag('circle', { cx: 200, cy: 78, r: 5, fill: accent });
  s += tag('g', {}, half(bg)) + tag('g', { transform: 'translate(400 0) scale(-1 1)' }, half(bg));
  let body = tag('line', { x1: 200, y1: 150, x2: 200, y2: 300, stroke: accent, 'stroke-width': 1.4 });
  body += tag('ellipse', { cx: 200, cy: 176, rx: 9.5, ry: 15, fill: bg, 'stroke-width': 1.3 });
  body += tag('path', { d: Array.from({ length: 7 }, (_, j) => `M193 ${168 + j * 3}H207`).join(''), 'stroke-width': 0.6, opacity: 0.7 });
  for (let n = 0; n < 8; n++) body += tag('ellipse', { cx: 200, cy: 198 + n * 10, rx: f(8.5 - n * 0.75), ry: 5.4, fill: bg, 'stroke-width': 1.1 });
  body += tag('rect', { x: 196.5, y: 206, width: 7, height: 34, rx: 2, fill: accent, stroke: 'none', opacity: 0.95 });
  body += tag('circle', { cx: 200, cy: 160, r: 5.5, fill: bg, 'stroke-width': 1.2 });
  s += tag('g', { stroke: 'currentColor' }, body);
  const defs = `<defs><clipPath id="cUp"><path d="${UP}"/></clipPath><clipPath id="cLo"><path d="${LO}"/></clipPath>` +
    `<radialGradient id="halo"><stop offset="0" stop-color="${accent}" stop-opacity=".55"/><stop offset="1" stop-color="${accent}" stop-opacity="0"/></radialGradient></defs>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" color="${ink}" style="color:${ink}"><title>Lumyth</title>${defs}${s}</svg>\n`;
}

// Solid moth for small sizes: the same wing outlines, filled. Box fits the wings and antennae.
export const MARK_BOX = '26 50 348 324';
export function markInner(wing = 'currentColor', core = '#b794ff') {
  const w = `<path d="${UP}"/><path d="${LO}" opacity=".7"/>`;
  return `<g fill="${wing}">${w}<g transform="translate(400 0) scale(-1 1)">${w}</g></g>` +
    `<rect x="193" y="160" width="14" height="124" rx="7" fill="${core}"/>` +
    `<g fill="none" stroke="${core}" stroke-width="7" stroke-linecap="round"><path d="M197 164C190 138 178 116 160 102"/><path d="M203 164C210 138 222 116 240 102"/></g>`;
}
const mark = (wing, core) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${MARK_BOX}"><title>Lumyth</title>${markInner(wing, core)}</svg>\n`;

fs.writeFileSync(path.join(OUT, 'lumyth-emblem-dark.svg'), emblem({ ink: '#dccbff', bg: '#0b0912', accent: '#b794ff', glow: true }));
fs.writeFileSync(path.join(OUT, 'lumyth-emblem-light.svg'), emblem({ ink: '#2a1458', bg: '#f3eee4', accent: '#6d3fd6', glow: false }));
fs.writeFileSync(path.join(OUT, 'lumyth-mark-light.svg'), mark('#ece9f4', '#b794ff'));
fs.writeFileSync(path.join(OUT, 'lumyth-mark-dark.svg'), mark('#1a0b3a', '#6d3fd6'));
// favicon: the solid moth on a dark rounded square, readable on light and dark tab bars
fs.writeFileSync(path.join(ROOT, 'public', 'favicon.svg'),
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#140a2c"/>` +
  `<svg x="5" y="7" width="54" height="50" viewBox="${MARK_BOX}">${markInner('#efe7ff', '#b794ff')}</svg></svg>\n`);
console.log('wrote', fs.readdirSync(OUT).join(', '), '+ favicon.svg');
