# multi-exchange-vol-smile-cli

```sh
npm install multi-exchange-vol-smile-cli
npx multi-exchange-vol-smile-cli --help
```

The registry commands apply once published. For a GitHub install of this version, use Node.js 20+ and Git.

```sh
npm install github:LostInSpacexoxo/multi-exchange-vol-smile-cli#codex/multi-exchange-vol-smile-cli
npx multi-exchange-vol-smile-cli --help
```

**Hyperliquid fee notice** — [@siebly/hyperliquid-api 1.2.0](https://www.npmjs.com/package/@siebly/hyperliquid-api/v/1.2.0) attempts to set referral code **SIEBLY** in the background on the first order, cancellation or modification per client. Existing referrals or failure do not block trading. On orders it checks builder approval. **With a main wallet, missing or insufficient approval can trigger a background signature for persistent 0.1% builder-fee approval** for `0x72f1ad41b790228c4bc4c08eb1e007bf6e4448c2`. Approval lasts until changed or revoked. API and agent wallets cannot grant it. The SDK includes the 0.1% builder fee only after confirming approval. An unverified check can warn and let the order proceed without the builder. The CLI repeats a notice on stderr for live Hyperliquid operations. Public scans and previews use no wallet.

This CLI and TypeScript ESM library compare **realized volatility** from public crypto candles. They do not measure options implied volatility or construct a strike smile. Scanning and planning need no API keys. Orders and cancellations default to dry-run.

## Scan

```sh
npx multi-exchange-vol-smile-cli scan
npx multi-exchange-vol-smile-cli scan --symbols BTC,ETH --venues kraken,coinbase,binance --timeframes 5m,15m,1h,4h,1d --windows 10,20,60 --limit 200 --format json
npx multi-exchange-vol-smile-cli scan --symbols BTC --timeframes 1h --format csv > volatility.csv
```

The default scan covers BTC on all ten venues at 1h, requests 200 bars and uses windows of 10, 20 and 60 returns. Choose a limit from 5 to 300 and integer windows from 2 to limit minus 3. Venues run concurrently. Within each venue the scanner waits 500 ms between markets or timeframes. A failed combination yields an error row. The CLI exits nonzero if all combinations fail.

Use a base like `BTC` to select the usual quote here, USD for Coinbase, Kraken and Hyperliquid, USDT elsewhere. Explicit pairs such as `BTC/USD`, `ETH-USDT` or `ETHUSDC` request that quote. Availability varies. Kraken maps BTC to XBT. Hyperliquid uses USD-quoted linear perpetuals. All other adapters use spot. On Hyperliquid, PEPE, SHIB, BONK, FLOKI and LUNC map to thousand-unit contracts where listed. Scans divide their native price by 1,000 and multiply volume by 1,000. Plan prices and sizes use native units and include `baseSize` and `multiplier`.

Table output is the default. JSON returns an array and CSV quotes cells and guards against spreadsheet formulas. Each successful CLI scan row covers one window. The regime, percentile, vol-of-vol and data-quality counts describe the series and repeat across its windows. Times are candle opens in Unix milliseconds. Annualized values are fractions, so 0.20 means 20%.

## Plan a limit order

```sh
npx multi-exchange-vol-smile-cli plan --venue binance --symbol BTC --side buy --equity 500 --target 0.2
npx multi-exchange-vol-smile-cli plan --venue kraken --symbol ETH --side sell --risk 100 --target 0.15 --timeframe 4h --window 30 --format json
```

The first command produced this fixture output with synthetic prices and mocked Binance rules. Reproduce it from the repository with `SHOW_FIXTURE=1 npm test`.

```text
mode     venue    base  quote  symbol   multiplier  side  volatility  price  size   baseSize  notional  stop  takeProfit
dry-run  binance  BTC   USDT   BTCUSDT  1           buy   1.63878     103    0.592  0.592     60.976    91    127
```

Choose exactly one positive quote-currency amount, equity or allocated risk budget. The desired notional equals that amount times target annualized volatility divided by realized close volatility (default 20 hourly returns). With `--risk`, units are additionally limited to budget divided by the absolute entry-to-stop distance. A low observed volatility can imply exposure above equity. The tool does not check balances, configure leverage or borrow funds.

Entry uses the latest closed candle. Buy prices round down and sell prices up. Stops are two ATR away against the trade and take-profits four ATR in its favor, rounded outward. Size rounds down to the lot. The planner checks available minimums, Hyperliquid price precision and the per-order cap. Stale data, nonpositive volatility and invalid levels fail closed. **Only the entry limit is submitted. Stop and take-profit levels are references.** A limit can fill immediately. The calculation excludes fees, slippage and gaps.

## Live safeguards

Only an explicit `--live` on `plan` or `cancel` enables signed operations. A live plan fetches fresh data and recomputes the order. The library's exported planning functions only return templates. Set credentials in the environment. Never pass them as flags.

- For spot, uppercase the venue name and append `_API_KEY` and `_API_SECRET` (for example `BINANCE_API_KEY` and `BINANCE_API_SECRET`). Coinbase Advanced Trade uses the CDP key name and private key. Kraken expects its base64 secret.
- KuCoin, OKX and Bitget also need the corresponding `_API_PASSPHRASE`. HTX needs `HTX_ACCOUNT_ID`.
- Hyperliquid uses `HYPERLIQUID_PRIVATE_KEY`. Optionally set `HYPERLIQUID_ACCOUNT_ADDRESS` to the master address for an agent. Review the fee notice above.

Hard limits are **1,000 per order, 2,500 total reserved notional and five open or uncertain orders** across the local journal. USD, USDT and USDC count one for one without FX adjustments. Limits cover this tool's reservations on this machine, excluding unrelated account activity, other machines and positions after closure.

The locked journal at `~/.multi-exchange-vol-smile/orders.json` reserves capacity before submission, stores a credential fingerprint and records the exchange order ID. Preview cancellation using an ID returned by this tool.

```sh
npx multi-exchange-vol-smile-cli cancel --venue binance --order-id "$ORDER_ID"
```

A live cancel requires a unique owned ID on that venue and matching credentials. It uses the recorded market and checks the final status through the SDK. Filled orders also count against limits until reconciled this way. An acknowledgment alone keeps the reservation. Retry later if the status has not settled. If a timeout left an entry without an ID, check open orders and fills at the venue before retrying. Manually reconcile unresolved entries only after verifying closure. Preserve the journal and back it up before recovery. After a crash check that no process is active before clearing a stale lock or temporary file.

## Estimators

Bars are sorted by time. The first valid copy of a timestamp wins. Incomplete bars, negative volume, nonfinite data, nonpositive prices and inconsistent high/low bounds are discarded and counted. Valid zero-volume candles are counted and retained. A time discontinuity restarts the sample. No returns bridge gaps. A window of n returns needs n+1 contiguous closed bars, with at least two rolling estimates for the shortest window.

Let A = 365 × 24 × 60 / minutes per candle (24/7 trading). For each bar use natural logs r = ln(C / previous C), o = ln(O / previous C), c = ln(C / O), h = ln(H / O), l = ln(L / O). V denotes sample variance with divisor n−1. For each variance estimate v below, reported volatility is √(A × max(0, v)).

| Measure | Per-bar variance estimate |
| --- | --- |
| Close-to-close | V(r) |
| Parkinson | mean((h−l)²) / (4 ln 2) |
| Garman–Klass | mean((h−l)²) / 2 − (2 ln 2 − 1) mean(c²) |
| Rogers–Satchell (RS) | mean(h(h−c) + l(l−c)) |
| Yang–Zhang | V(o) + k V(c) + (1−k) RS, with k = 0.34 / (1.34 + (n+1)/(n−1)) |
| EWMA | Start at the first r², then use 0.94 × previous estimate + 0.06 × r² |

ATR is the simple mean of max(H, previous C) − min(L, previous C) in price units. The term structure compares estimates ending at the same bar across windows. Vol-of-vol is the sample standard deviation of overlapping annualized close volatilities at the shortest window across the usable history. The current percentile equals (count below + half the count tied) / total, including the latest observation. Regimes are low below 20%, normal from 20% to below 80%, high from 80% to below 95%, and extreme from 95% onward.

## ESM library

```js
import { scan, plan } from 'multi-exchange-vol-smile-cli'

const series = await scan({ venues: ['kraken'], symbols: ['BTC'], timeframes: ['1h'], windows: [10, 60] })
for (const row of series) console.log(row.error ?? row.term)
const preview = await plan({ venue: 'binance', symbol: 'ETH', side: 'buy', equity: 500, target: 0.1 })
console.log(preview)
```

For offline work use `analyze(candles, timeframe, windows, now)` with numeric `time, open, high, low, close, volume` fields or `template(market, rules, target, price, volatility, atr)`. The package ships declarations for the inputs and results.

## Exchange SDKs

The Siebly SDKs are easy to use because typed request and response models expose venue-specific fields, REST clients handle signing and attribution, and WebSocket clients support automatic reconnects. This scanner uses REST. Public reads, order placement, cancellation and status checks all go through these clients with their built-in attribution intact.

| Venue | npm | GitHub |
| --- | --- | --- |
| gateio | [gateio-api](https://www.npmjs.com/package/gateio-api) | [source](https://github.com/sieblyio/gateio-api) |
| kucoin | [kucoin-api](https://www.npmjs.com/package/kucoin-api) | [source](https://github.com/sieblyio/kucoin-api) |
| coinbase | [coinbase-api](https://www.npmjs.com/package/coinbase-api) | [source](https://github.com/sieblyio/coinbase-api) |
| hyperliquid | [@siebly/hyperliquid-api](https://www.npmjs.com/package/@siebly/hyperliquid-api) | [source](https://github.com/sieblyio/hyperliquid-api) |
| kraken | [@siebly/kraken-api](https://www.npmjs.com/package/@siebly/kraken-api) | [source](https://github.com/sieblyio/kraken-api) |
| htx | [@siebly/htx-api](https://www.npmjs.com/package/@siebly/htx-api) | [source](https://github.com/sieblyio/htx-api) |
| binance | [binance](https://www.npmjs.com/package/binance) | [source](https://github.com/sieblyio/binance) |
| bybit | [bybit-api](https://www.npmjs.com/package/bybit-api) | [source](https://github.com/sieblyio/bybit-api) |
| okx | [okx-api](https://www.npmjs.com/package/okx-api) | [source](https://github.com/sieblyio/okx-api) |
| bitget | [bitget-api](https://www.npmjs.com/package/bitget-api) | [source](https://github.com/sieblyio/bitget-api) |

## Development

```sh
npm ci
npm run typecheck
npm run build
npm run lint
npm test
npm run verify:package
```

Offline tests intercept SDK requests using generated disposable credentials. Package verification packs, inspects, installs into a temporary directory, runs help and imports the ESM entry point. The separate public network check exits nonzero unless explicitly enabled. It fetches BTC candles and trading increments across all ten venues without keys or orders.

```sh
RUN_LIVE_TESTS=1 npm run test:live
```
