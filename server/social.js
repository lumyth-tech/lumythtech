// KOL activity for a token: known traders (from the feed's wallet tags) among its top traders.
import * as feed from './feed.js';
import { checkAddress } from './chain.js';

const KOL_TAGS = new Set(['kol', 'renowned']);
const isKol = w => !w.isPool && ((w.allTags || []).some(t => KOL_TAGS.has(t)) || !!w.handle);

/** Known traders (KOLs, renowned wallets, wallets with an X account) among the token's top traders. */
export async function kols(token) {
  token = checkAddress(token);
  if (!feed.enabled()) return { enabled: false, list: [] };
  const [traders, info] = await Promise.all([feed.traders(token, 'profit', 100), feed.tokenInfo(token).catch(() => null)]);
  const list = traders.filter(isKol).map(w => ({
    wallet: w.wallet, name: w.name, handle: w.handle, kol: (w.allTags || []).includes('kol'),
    tags: (w.allTags || []).filter(t => t !== 'transfer_in').slice(0, 3),
    buyUsd: w.buyUsd, sellUsd: w.sellUsd, profitUsd: w.profitUsd, lastActive: w.lastActive,
  }));
  return { enabled: true, renowned: info?.wallets?.renowned ?? null, smart: info?.wallets?.smart ?? null, scanned: traders.length, list };
}
