// Workspaces: each person keeps as many desk tabs as they like (a token plus the panes they want), saved on
// the server so they follow them to any device. Stored in data/workspaces.json, keyed by owner or member email.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './env.js';

const FILE = path.join(ROOT, 'data', 'workspaces.json');
export const PANES = ['price', 'market', 'holders', 'flow', 'traders', 'kol', 'trades'];
const MAX_PER_USER = 1000; // effectively unlimited; the cap only stops abuse

function load() { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return {}; } }
function save(db) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE + '.tmp', JSON.stringify(db), { mode: 0o600 });
  fs.renameSync(FILE + '.tmp', FILE);
}
const fail = (status, message) => Object.assign(new Error(message), { status });

export function list(user) { return load()[user] || []; }

/** Replaces the user's workspaces with a cleaned copy of `items`. */
export function put(user, items) {
  if (!Array.isArray(items)) throw fail(400, 'Workspaces must be a list');
  if (items.length > MAX_PER_USER) throw fail(400, `At most ${MAX_PER_USER} workspaces`);
  const clean = items.map((w, i) => ({
    id: String(w.id || '').replace(/[^\w-]/g, '').slice(0, 24) || 'w' + Date.now().toString(36) + i,
    name: String(w.name || 'Workspace').slice(0, 40),
    token: /^0x[a-fA-F0-9]{40}$/.test(w.token || '') ? w.token : null,
    symbol: w.symbol ? String(w.symbol).slice(0, 16) : null,
    panes: Array.isArray(w.panes) ? PANES.filter(p => w.panes.includes(p)) : PANES.slice(),
  }));
  const db = load(); db[user] = clean; save(db);
  return clean;
}

/** Drops all of a user's workspaces (used when a member deletes their account). */
export function dropUser(user) { const db = load(); delete db[user]; save(db); }
