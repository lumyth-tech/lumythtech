// Sign-ups and member accounts, stored in data/signups.json (owner-readable only).
// Sign-up takes only an email; Lumyth then emails a link to set a password. "Forgot password" sends a
// one-time reset link. Members get an account page; the desk stays the owner's (see auth.js).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ROOT } from './env.js';
import { sendWelcome, sendReset, PUBLIC_URL } from './mail.js';
import { dropUser as dropWorkspaces } from './workspaces.js';

const FILE = path.join(ROOT, 'data', 'signups.json');
const KEYFILE = path.join(ROOT, 'data', 'session.key');
const MAX = 50000;
const EMAIL = /^[^\s@<>"]{1,64}@[^\s@<>"]+\.[a-z]{2,}$/i;
const COOKIE = 'lumyth_u';
const TTL = 30 * 24 * 3600;
const WELCOME_TTL = 24 * 3600e3, RESET_TTL = 3600e3;

function load() { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return []; } }
function save(list) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE + '.tmp', JSON.stringify(list, null, 1), { mode: 0o600 });
  fs.renameSync(FILE + '.tmp', FILE);
}
const fail = (status, message) => Object.assign(new Error(message), { status });
const norm = raw => String(raw || '').trim().toLowerCase();
const sha = s => crypto.createHash('sha256').update(s).digest('hex');

// Session signing key: random, created once, kept in data/.
function sessionKey() {
  try { return fs.readFileSync(KEYFILE); } catch {}
  const k = crypto.randomBytes(32);
  fs.mkdirSync(path.dirname(KEYFILE), { recursive: true });
  fs.writeFileSync(KEYFILE, k, { mode: 0o600 });
  return k;
}
const KEY = sessionKey();

// ---------- rate limits ----------
const buckets = new Map();
function limit(key, max, windowMs, message) {
  const now = Date.now(), t = (buckets.get(key) || []).filter(x => now - x < windowMs);
  if (t.length >= max) throw fail(429, message);
  t.push(now); buckets.set(key, t);
}
setInterval(() => { const now = Date.now(); for (const [k, t] of buckets) if (!t.some(x => now - x < 3600e3)) buckets.delete(k); }, 600e3).unref();

// ---------- passwords and tokens ----------
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  return `scrypt$${salt.toString('base64')}$${crypto.scryptSync(pw, salt, 32).toString('base64')}`;
}
function checkPassword(pw, stored) {
  const [, salt, hash] = String(stored || '').split('$');
  if (!salt || !hash) { crypto.scryptSync(pw, 'x', 32); return false; } // same work either way
  const a = crypto.scryptSync(pw, Buffer.from(salt, 'base64'), 32), b = Buffer.from(hash, 'base64');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function validPassword(pw) {
  pw = String(pw || '');
  if (pw.length < 8) throw fail(400, 'Use at least 8 characters');
  if (pw.length > 200) throw fail(400, 'Password is too long');
  return pw;
}
/** Puts a fresh one-time token on the account and returns the link that carries it. */
function issueToken(acc, ttl) {
  const token = crypto.randomBytes(32).toString('base64url');
  acc.tokenHash = sha(token); acc.tokenExp = Date.now() + ttl;
  return `${PUBLIC_URL}/reset?token=${token}`;
}

// ---------- sessions ----------
const mac = v => crypto.createHmac('sha256', KEY).update(v).digest('base64url');
function cookieFor(acc, secure) {
  const v = `${Buffer.from(acc.email).toString('base64url')}.${Math.floor(Date.now() / 1000) + TTL}.${acc.ver || 0}`;
  return `${COOKIE}=${v}.${mac(v)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${TTL}${secure ? '; Secure' : ''}`;
}
export const clearCookie = secure => `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`;
/** The signed-in member's account, or null. */
export function member(cookieHeader) {
  const m = String(cookieHeader || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`)); if (!m) return null;
  const parts = m[1].split('.'); if (parts.length !== 4) return null;
  const v = parts.slice(0, 3).join('.'), sig = Buffer.from(parts[3]), want = Buffer.from(mac(v));
  if (sig.length !== want.length || !crypto.timingSafeEqual(sig, want)) return null;
  if (Number(parts[1]) < Date.now() / 1000) return null;
  const email = Buffer.from(parts[0], 'base64url').toString();
  const acc = load().find(s => s.email === email);
  return acc && acc.hash && String(acc.ver || 0) === parts[2] ? acc : null;
}
const pub = a => ({ email: a.email, signedUpAt: a.at, hasPassword: !!a.hash, passwordSetAt: a.pwAt || null });

// ---------- public flows ----------
/** Sign-up with an email; sends the set-password link. 5 per IP per hour. */
export async function signup(ip, raw) {
  limit('su:' + ip, 5, 3600e3, 'Too many sign-ups from this connection. Try again later.');
  const email = norm(raw);
  if (email.length > 254 || !EMAIL.test(email)) throw fail(400, 'Enter a valid email address');
  const list = load();
  if (list.some(s => s.email === email)) return { ok: true, already: true };
  if (list.length >= MAX) throw fail(503, 'Sign-ups are full right now');
  const acc = { email, at: new Date().toISOString() };
  const link = issueToken(acc, WELCOME_TTL);
  list.push(acc); save(list);
  sendWelcome(email, link).catch(e => console.error('welcome mail', email, e.message));
  return { ok: true };
}

/** Sends a reset link if the email has an account. Always answers the same, so it never reveals who signed up. */
export async function forgot(ip, raw) {
  limit('fg:' + ip, 5, 3600e3, 'Too many requests from this connection. Try again later.');
  const email = norm(raw);
  if (!EMAIL.test(email)) throw fail(400, 'Enter a valid email address');
  const list = load(), acc = list.find(s => s.email === email);
  if (acc) {
    try { limit('fge:' + email, 3, 3600e3, ''); } catch { return { ok: true }; } // quietly cap mails per address
    const link = issueToken(acc, RESET_TTL); save(list);
    sendReset(email, link).catch(e => console.error('reset mail', email, e.message));
  }
  return { ok: true };
}

/** Sets the password from a one-time link and signs the member in. */
export function reset(ip, token, password, secure) {
  limit('rs:' + ip, 10, 3600e3, 'Too many attempts. Try again later.');
  const pw = validPassword(password), h = sha(String(token || ''));
  const list = load(), acc = list.find(s => s.tokenHash && s.tokenHash === h);
  if (!acc || acc.tokenExp < Date.now()) throw fail(400, 'This link has expired or was already used. Ask for a new one.');
  acc.hash = hashPassword(pw); acc.pwAt = new Date().toISOString(); acc.ver = (acc.ver || 0) + 1;
  delete acc.tokenHash; delete acc.tokenExp;
  save(list);
  return { body: { ok: true, email: acc.email }, cookie: cookieFor(acc, secure) };
}

/** Email + password sign-in. 8 tries per 15 min per IP and per email. */
export async function login(ip, raw, password, secure) {
  const email = norm(raw);
  limit('li:' + ip, 8, 900e3, 'Too many attempts. Try again in 15 minutes.');
  limit('lie:' + email, 8, 900e3, 'Too many attempts. Try again in 15 minutes.');
  const acc = load().find(s => s.email === email);
  if (!checkPassword(String(password || ''), acc?.hash)) {
    await new Promise(r => setTimeout(r, 500));
    throw fail(401, acc && !acc.hash ? 'Set your password first: use the link in your welcome email, or "Forgot password".' : 'Wrong email or password');
  }
  return { body: { ok: true, email }, cookie: cookieFor(acc, secure) };
}

/** Changes the password; signs out other sessions. */
export function changePassword(cookieHeader, current, next, secure) {
  const me = member(cookieHeader); if (!me) throw fail(401, 'Sign in first');
  const pw = validPassword(next), list = load(), acc = list.find(s => s.email === me.email);
  if (!checkPassword(String(current || ''), acc.hash)) throw fail(400, 'Current password is wrong');
  acc.hash = hashPassword(pw); acc.pwAt = new Date().toISOString(); acc.ver = (acc.ver || 0) + 1;
  save(list);
  return { body: { ok: true }, cookie: cookieFor(acc, secure) };
}

/** Members get a daily number of agent questions (each one is a paid Claude call). */
const AGENT_PER_DAY = Number(process.env.MEMBER_AGENT_PER_DAY || 30);
export function agentQuota(email) { limit('ag:' + email, AGENT_PER_DAY, 24 * 3600e3, `Daily limit of ${AGENT_PER_DAY} agent questions reached. Try again tomorrow.`); }

/** Deletes the signed-in member's account after checking the password. */
export function deleteAccount(cookieHeader, password, secure) {
  const me = member(cookieHeader); if (!me) throw fail(401, 'Sign in first');
  if (!checkPassword(String(password || ''), me.hash)) throw fail(400, 'Password is wrong');
  save(load().filter(s => s.email !== me.email));
  try { dropWorkspaces('m:' + me.email); } catch {}
  return { body: { ok: true }, cookie: clearCookie(secure) };
}

export function me(cookieHeader) { const a = member(cookieHeader); if (!a) throw fail(401, 'Sign in first'); return pub(a); }

// ---------- owner views (desk login required) ----------
/** All sign-ups, newest first, without any secrets. */
export function listSignups() { return load().slice().reverse().map(a => ({ email: a.email, at: a.at, hasPassword: !!a.hash })); }

export function removeSignup(raw) {
  const email = norm(raw), list = load(), next = list.filter(s => s.email !== email);
  if (next.length === list.length) throw fail(404, 'Not found');
  save(next);
  return { ok: true };
}

/** CSV for spreadsheets / mail tools. A leading = + - @ is escaped so a spreadsheet never runs it as a formula. */
const cell = v => (/^[=+\-@]/.test(v) ? "'" + v : v);
export const signupsCsv = () => 'email,signed_up_at,password_set\n' + load().map(s => `${cell(s.email)},${s.at},${s.hash ? 'yes' : 'no'}`).join('\n') + '\n';
