// Loads ./.env into process.env (no dependency). Values already in the environment win.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** The project folder (one up from server/), so the app runs the same from any working directory. */
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const file = path.join(ROOT, '.env');
if (fs.existsSync(file)) {
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || line.trim().startsWith('#')) continue;
    const v = m[2].replace(/^["']|["']$/g, '');
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
}

const num = (k, d) => (process.env[k] !== undefined && process.env[k] !== '' ? Number(process.env[k]) : d);

export const ENV = {
  PORT: num('PORT', 5317),
  RPC_URL: process.env.RPC_URL || 'https://robinhood.drpc.org',
  ANTHROPIC_MODEL: process.env.ANTHROPIC_MODEL || 'claude-opus-5-5',
  // Automations: by default a live rule only proposes an order that the user signs in their own wallet.
  AUTO_EXECUTE: process.env.AUTO_EXECUTE === 'true',
  BOT_PRIVATE_KEY: process.env.BOT_PRIVATE_KEY || '',
  MAX_TRADE_ETH: num('MAX_TRADE_ETH', 0.01),
  DAILY_MAX_ETH: num('DAILY_MAX_ETH', 0.05),
  ENGINE_INTERVAL_SEC: num('ENGINE_INTERVAL_SEC', 60),
};

