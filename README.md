# Lumyth

[![Lumyth: your own agentic trading floor](public/og.png)](https://lumyth.tech)

Lumyth is a live trading desk for [Robinhood Chain](https://robinhoodchain.blockscout.com). Research a token, ask an AI agent about it, and swap from your own wallet, all on one screen.

**Live site:** [lumyth.tech](https://lumyth.tech) · **Guide:** [lumyth.tech/docs](https://lumyth.tech/docs) · **X:** [@lumythtech](https://x.com/lumythtech)

**$LUMYTH** official contract on Robinhood Chain: [`0xca51d86eb6e3df28C9f8cD01B9793Bb737A9E031`](https://robinhoodchain.blockscout.com/token/0xca51d86eb6e3df28C9f8cD01B9793Bb737A9E031)

![The Lumyth desk showing a token](docs/desk.png)

## What it does

- **Price and market:** candles from 5 minutes to 1 day, price, liquidity, volume and market cap.
- **Trades and flow:** Uniswap v3 and v4 swaps, and trades on Pons curves, read from the chain a few seconds after they happen.
- **Holders, top traders and KOL activity:** who holds the token, who made money on it, and which known wallets are in it.
- **AI agent:** answers questions in plain words using live data, and shows the token on the desk. It cannot trade.
- **Swaps:** New Pons tokens are bought from and sold to their own curve. For the rest Lumyth compares the Uniswap v3 and v4 pools, picks the route that pays the most, prepares the transaction and you sign it in your own wallet. It adds no fee and never holds your keys.
- **Workspaces:** keep as many desk tabs as you like, saved to your account.
- **Automations (desk owner only):** stop-loss, take-profit and trailing-stop rules, with backtests and a paper mode.

## Run it yourself

You need [Node.js](https://nodejs.org) 20 or newer.

```sh
git clone https://github.com/lumyth-tech/lumythtech.git
cd lumythtech
npm ci
npm start
```

Open `http://localhost:5317`. The desk is at `http://localhost:5317/app`.

Every setting is optional. To change any, copy `.env.example` to `.env` and edit it. The main ones:

| Setting | What it does | If left empty |
| --- | --- | --- |
| `DESK_PASSWORD` | Password for the desk owner | The desk opens only for direct local requests |
| `MARKET_API_URL`, `MARKET_API_KEY` | Main market data source | GeckoTerminal and DexScreener are used; holders, top traders and KOL activity are off |
| `ANTHROPIC_API_KEY` | Claude, for the agent | Uses your `ant auth login` sign-in if there is one, otherwise simple keyword answers |
| `RPC_URL` | Robinhood Chain RPC | A public, rate-limited endpoint |
| `RESEND_API_KEY` | Sends account emails | Links are written to the server log instead |

`.env.example` explains the rest. Never commit your `.env`.

## How it is built

A plain Node.js server with two dependencies ([viem](https://viem.sh) and the [Anthropic SDK](https://github.com/anthropics/anthropic-sdk-typescript)), and a frontend in plain HTML, CSS and JavaScript with no build step.

| Path | Contents |
| --- | --- |
| `server/index.js` | HTTP server and API routes |
| `server/chain.js` | Chain access, tokens and v3 pools |
| `server/route.js` | Swap routes over Uniswap v3, v4 and Pons curves, quotes and transactions |
| `server/pons.js` | Pons bonding curves: lookup in the launch factory, prices, quotes and calldata |
| `server/tape.js` | Live trades read from the chain |
| `server/market.js`, `server/feed.js` | Market data sources and caching |
| `server/agent.js` | The AI agent and its tools |
| `server/rules.js` | Automations, backtests and paper trading |
| `public/` | Landing page, desk, docs and account pages |
| `deploy/` | Setup, backup and restore scripts for an Ubuntu server. They are written for lumyth.tech, so change the domain before using them. |

## Current limits

- A token can be swapped while it is on its Pons curve, or when its Uniswap v3 or v4 pools lead to ETH directly, through USDG, or through one other token. Tokens that only trade on Uniswap v2, PancakeSwap or Virtuals cannot be swapped yet.
- A Pons token paired with a tokenized stock takes two swaps in a row while it is on its curve: ETH to the stock token, then that to the new token.
- The server keeps about 3 hours of trades per pool in memory. Older ones come from GeckoTerminal, which limits how often it can be called.

## Safety

- Uniswap v4 pools can run custom code. Before a v4 buy, Lumyth checks that the pool would buy the token back, and blocks the purchase if not. That does not rule out every scam: the code can behave differently later.
- Swaps are signed in your own wallet.
- Live automation rules only queue an order for you to sign. The server sends orders itself only if you set both `AUTO_EXECUTE=true` and `BOT_PRIVATE_KEY`. Both are off by default; if you turn them on, use a separate wallet with only what you can afford to lose.
- Found a security problem? Please don't post the details in a public issue.

Lumyth is not affiliated with Robinhood and gives no investment advice. Trading carries risk.
