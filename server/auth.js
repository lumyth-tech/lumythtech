// Desk login. The landing page and docs are public; the desk (app.html) and every /api route need a session.
// Set DESK_PASSWORD in .env on the server. Without it the desk is open only to direct local requests
// (no proxy headers), so a public deploy that forgot the password stays locked instead of open.
import crypto from 'node:crypto';

const PASSWORD = process.env.DESK_PASSWORD || '';
// The cookie key is derived from the password plus a per-install salt, so changing the password logs everyone out.
const KEY = crypto.createHash('sha256').update('lumyth-session\0' + (process.env.SESSION_SALT || '') + '\0' + PASSWORD).digest();
const COOKIE = 'lumyth_s';
const TTL = 7 * 24 * 3600;

export const enabled = () => !!PASSWORD;
const proxied = req => !!(req.headers['x-forwarded-for'] || req.headers['x-real-ip']);
export const clientIp = req => String(req.headers['x-real-ip'] || req.socket.remoteAddress || '');
const isHttps = req => req.headers['x-forwarded-proto'] === 'https';

const sign = v => crypto.createHmac('sha256', KEY).update(v).digest('base64url');
const same = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };

function cookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('='); if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

/** True when this request may use the desk. */
export function allowed(req) {
  if (!PASSWORD) return !proxied(req);
  const v = cookies(req)[COOKIE]; if (!v) return false;
  const [exp, mac] = v.split('.');
  return !!mac && Number(exp) > Date.now() / 1000 && same(mac, sign(exp));
}

// Login attempts: 8 per 15 minutes per IP, plus a short delay on every failure.
const tries = new Map();
function limited(ip) {
  const now = Date.now(), t = (tries.get(ip) || []).filter(x => now - x < 15 * 60e3);
  tries.set(ip, t);
  return t.length >= 8;
}

/** Checks the password; returns the Set-Cookie value on success. Throws {status} on failure. */
export async function login(req, password) {
  const ip = clientIp(req);
  if (!PASSWORD) throw Object.assign(new Error('DESK_PASSWORD is not set on the server'), { status: 503 });
  if (limited(ip)) throw Object.assign(new Error('Too many attempts. Try again in 15 minutes.'), { status: 429 });
  const h = s => crypto.createHash('sha256').update(String(s)).digest();
  if (!crypto.timingSafeEqual(h(password || ''), h(PASSWORD))) {
    tries.get(ip).push(Date.now());
    await new Promise(r => setTimeout(r, 600));
    throw Object.assign(new Error('Wrong password'), { status: 401 });
  }
  tries.delete(ip);
  const exp = String(Math.floor(Date.now() / 1000) + TTL);
  return `${COOKIE}=${exp}.${sign(exp)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${TTL}${isHttps(req) ? '; Secure' : ''}`;
}

export const logoutCookie = req => `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${isHttps(req) ? '; Secure' : ''}`;
