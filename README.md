# Tokenized Stock Premium Tracker

**Is that tokenized stock on Solana trading above or below the real stock, and how much can you actually trade?**

Tokenized Stock Premium Tracker is a live dashboard for tokenized stocks and ETFs on Solana (xStocks such as NVDAx, TSLAx, AAPLx, SPYx, QQQx, GLDx and more). For each token it shows the **premium or discount** against the real US stock price, puts **the risk next to every number** (Solana liquidity, recent trades, executable trade-size quotes, issuer controls on the mint), and raises **alerts** when a gap crosses your threshold.

Live app: https://tokenized-stock-premium-tracker.vercel.app

Built from December 2026 for the CoinGecko × Superteam **Long Tail** hackathon (Trading & Financial Markets track).

## Screenshots

| Premium table and headline cards | History, trade size and issuer controls | Alerts and method |
| --- | --- | --- |
| ![Premium table](media/screenshot-1-table.png) | ![Token detail](media/screenshot-2-detail.png) | ![Alerts and method](media/screenshot-3-alerts.png) |

## What it shows

- **Premium / discount table** for 20 tokenized stocks and ETFs on Solana. Each row shows the reference price, the CoinGecko aggregate price and its gap, the Solana DEX price per share and its gap, liquidity, 24h volume, trades in the last hour, and risk badges.
- **US market hours handling.** When the US market is open, gaps are measured against the live regular-session price. When it is closed (tokens keep trading 24/7), gaps are measured against the **last close** and clearly labelled, because gaps are expected then.
- **Headline cards:** median absolute gap, largest gap above and below, how many tokens are over your alert, and a multiplier check.
- **7-day premium history** (hourly): token price per share from its main Solana pool vs the reference hourly bars, with the gap per hour. Market-closed hours are shaded and drawn in grey.
- **How big can you trade?** Executable buy and sell prices per share for $1K, $10K and $50K from Jupiter routing on Solana, the price impact, and the gap vs the reference if you bought now.
- **Issuer controls panel** read from the Solana mint: token program, supply, Scaled UI multiplier, mint authority, freeze authority, permanent delegate, pausable state and transfer hook.
- **Alerts:** choose a threshold (0.25%, 0.5%, 1% or 2%). Rows over it are highlighted, entries go to an alert log, and you can turn on browser notifications. Data refreshes every 60 seconds. Nothing is ever traded.

## The premium method

`gap % = (token price per share ÷ reference price − 1) × 100`

1. **Reference price**: regular-session US price from the Yahoo Finance chart API (keyless), with the Nasdaq quote API as fallback. Its source and timestamp are shown. The market state (open or closed) comes from the regular trading period in the same response.
2. **Token price, two ways**:
   - **CoinGecko aggregate** (`/coins/markets`), which is per share.
   - **Solana DEX price** from CoinGecko onchain data (`tokens/multi`). This price is per *raw token*. xStocks mints use the Token-2022 **Scaled UI Amount** extension: displayed balance = raw amount × multiplier, used for corporate actions such as dividends and splits. So the tracker reads the multiplier from the mint over Solana RPC and divides: **price per share = raw token price ÷ multiplier**.
   - Example from the live data: NFLXx has a multiplier of 10 after the stock split. The raw onchain price would show a gap of about +890%, while per share it is within about 1% of NFLX.
   - For history, the multiplier in force at each hour is used (the old one before `newMultiplierEffectiveTimestamp`, the new one after).
3. **Trade size**: Jupiter quotes for USDC → token (buy) and token → USDC (sell). Output amounts are converted to shares with the multiplier. Impact is measured against the mid of the $1K buy and sell quotes.

## Caveats

- Outside US market hours the reference is the last close, so gaps include news and futures moves since then. The page labels this everywhere.
- Pre-market and after-hours stock prices are not used as the reference.
- Tokens with thin liquidity or no recent trades can show stale prices. They are dimmed and flagged ("Thin", "Low liquidity", "No trades 1h"), and the headline cards can be limited to tokens with $250K+ liquidity and recent trades.
- When the CoinGecko aggregate and Solana DEX prices differ by more than 1%, the row is flagged "Sources differ".
- Reference data comes from free public endpoints and may be delayed or unavailable. If it is, the row shows "No reference" rather than a made-up number.

## How CoinGecko API is used

All CoinGecko calls run on the server with the Pro API key from `COINGECKO_API_KEY` (header `x-cg-pro-api-key`). The key never reaches the browser.

| Endpoint | Used for |
| --- | --- |
| `GET /coins/{id}` | Solana mint address (`platforms.solana`) and decimals for each tokenized stock (cached 12h). |
| `GET /coins/markets?ids=…` | CoinGecko aggregate price per share, 24h change, market cap and last update. |
| `GET /onchain/networks/solana/tokens/multi/{addresses}?include=top_pools` | Solana onchain token price, total liquidity, 24h volume and top pools (DEX, liquidity, 1h and 24h trade counts). |
| `GET /onchain/networks/solana/pools/{pool}/ohlcv/hour` | 7 days of hourly prices from the token's main Solana pool, for the premium history. |
| `GET /onchain/networks/solana/pools/{pool}/trades` | Time of the last trade (staleness). |

The `coins/categories` and `coins/markets?category=xstocks-ecosystem` endpoints were used while building to find the covered tokens.

## How Solana is used

- **Solana mainnet RPC** `getMultipleAccounts` (jsonParsed) on every mint, one call for all 20. It reads supply, decimals, mint authority, freeze authority and Token-2022 extensions: **Scaled UI Amount** (the multiplier needed for correct prices), permanent delegate, pausable, transfer hook, default account state and confidential transfers.
- **Solana DEX prices and liquidity** from Solana pools (Raydium CLMM, Meteora, Orca and others) via CoinGecko onchain data.
- **Jupiter quote API** for executable trade-size prices routed across Solana DEXes.
- Links to Solscan for every mint.

## Run it locally

Requirements: Node.js 20 or newer and a CoinGecko Pro API key.

```bash
git clone https://github.com/lynoronchain/tokenized-stock-premium-tracker.git
cd tokenized-stock-premium-tracker
npm install
COINGECKO_API_KEY=your_coingecko_pro_api_key npm start   # open http://localhost:3003
```

Optional: `SOLANA_RPC_URL` to use your own Solana RPC endpoint. See `.env.example`.

### Deploy on Vercel

The repo includes `api/index.js` and `vercel.json`. Import it into Vercel, add `COINGECKO_API_KEY` (Production and Preview), and deploy.

## Project layout

```
server.js        Express app: data collection, premium math, caching, /api/overview, /api/token/:id
api/index.js     Vercel entry point
public/          index.html, style.css, app.js (table, chart, alerts, issuer panel)
media/           README screenshots
```

## Attribution

Data provided by [CoinGecko](https://www.coingecko.com), following the [CoinGecko attribution guide](https://brand.coingecko.com/resources/attribution-guide). Reference stock prices from Yahoo Finance (fallback: Nasdaq). Trade-size quotes from Jupiter. Mint data from Solana mainnet RPC.

## Not financial advice

This tool shows measurements only. A gap is not a recommendation, there are no predictions, and nothing is traded. Tokenized stocks carry issuer, liquidity and market-hours risks. Do your own research.

## License

MIT
