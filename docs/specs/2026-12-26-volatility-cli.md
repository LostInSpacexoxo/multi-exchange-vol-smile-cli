# Realized volatility scanner v0.1.0

## Goal
Ship a typed Node 20+ ESM library and CLI to scan public crypto candles, compare realized volatility across horizons and prepare volatility-targeted limit orders.

## Decisions
- Use each of the ten exchange SDKs directly for candles, instrument rules and signed operations. Prefer spot markets and use linear perpetuals for Hyperliquid. Normalize timestamps to milliseconds and quantities to base units.
- Use only closed, validated, contiguous bars for estimates. Report data issues. Use continuous crypto calendar time and document all estimators.
- Default to previews. Require explicit live intent, credentials, fixed exposure ceilings and a persistent local ownership journal for execution. Keep SDK attribution and disclose Hyperliquid fees.
- Size from annual close volatility. Use two ATR for the stop and four for take-profit. Only the entry is executable. Reserve up to 1,000 per order and 2,500 total across five slots. Retain uncertain reservations until reconciled and confirm terminal status through each SDK.
- Provide table, JSON and spreadsheet-safe CSV output. Ship built modules, declarations and an executable with npm.

## Acceptance criteria
A failure at one venue leaves other scans usable. Orders respect price and size increments and caps. Unknown orders cannot be canceled. All ten SDKs retain attribution in intercepted signed requests. Help, example output, formulas, installation and live safeguards are documented.

## Test plan
Use deterministic candles and intercepted SDK transports for offline analytics, CLI, adapter and safety tests. Run strict typecheck, lint, build and package installation smoke tests. Gate real keyless checks behind RUN_LIVE_TESTS=1 and verify the closed gate. Production access is prohibited during development.
