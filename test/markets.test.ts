import test from "node:test";
import assert from "node:assert/strict";
import nock from "nock";
import { candles, market, rules, venues } from "../src/markets.js";
import { scan } from "../src/scan.js";

import { hyperMetadata } from "./mock.js";
test.afterEach(() => nock.cleanAll());
const t = 1700000000000;
const s = t / 1000;
const row = [t, 100, 103, 99, 102, 5];
const binance = {
  symbols: [
    {
      filters: [
        { filterType: "PRICE_FILTER", tickSize: "0.01" },
        { filterType: "LOT_SIZE", stepSize: "0.001", minQty: 0.001 },
      ],
    },
  ],
};
const fixtures = {
  gateio: [
    [[s, 510, 102, 103, 99, 100, 5, true]],
    { precision: 2, amount_precision: 3 },
  ],
  kucoin: [
    { code: "200000", data: [[s, 100, 102, 103, 99, 5]] },
    {
      code: "200000",
      data: { priceIncrement: "0.01", baseIncrement: "0.001" },
    },
  ],
  coinbase: [
    {
      candles: [
        { start: s, open: 100, high: 103, low: 99, close: 102, volume: 5 },
      ],
    },
    { price_increment: "0.01", base_increment: "0.001" },
  ],
  hyperliquid: [
    [{ t, o: 100, h: 103, l: 99, c: 102, v: 5 }],
    { universe: [{ name: "BTC", szDecimals: 3 }] },
  ],
  kraken: [
    {
      error: [],
      result: { XXBTZUSD: [[s, 100, 103, 99, 102, 101, 5, 8]], last: s },
    },
    { error: [], result: { XXBTZUSD: { tick_size: "0.01", lot_decimals: 3 } } },
  ],
  htx: [
    {
      status: "ok",
      data: [{ id: s, open: 100, high: 103, low: 99, close: 102, amount: 5 }],
    },
    { status: "ok", data: [{ symbol: "btcusdt", pp: 2, ap: 3 }] },
  ],
  binance: [[row], binance],
  bybit: [
    { retCode: 0, result: { list: [row] } },
    {
      retCode: 0,
      result: {
        list: [
          {
            priceFilter: { tickSize: "0.01" },
            lotSizeFilter: { basePrecision: "0.001" },
          },
        ],
      },
    },
  ],
  okx: [
    { code: "0", msg: "", data: [row] },
    { code: "0", msg: "", data: [{ tickSz: "0.01", lotSz: "0.001" }] },
  ],
  bitget: [
    { code: "00000", data: [row] },
    { code: "00000", data: [{ pricePrecision: "2", quantityPrecision: "3" }] },
  ],
};
for (const venue of venues)
  test(venue + " normalizes candles and instruments", async () => {
    if (venue === "hyperliquid") hyperMetadata();
    const pair = market(venue, "btc");
    for (const body of fixtures[venue]) {
      nock(venue === "hyperliquid" ? "https://api.hyperliquid.xyz" : /https:.*/)
        .intercept(/.*/, venue === "hyperliquid" ? "POST" : "GET")
        .reply(200, function (path) {
          if (venue === "htx") assert.doesNotMatch(path, /symbols=NA/);
          return body;
        });
    }
    assert.deepEqual(await candles(pair, "1h"), [
      { time: t, open: 100, high: 103, low: 99, close: 102, volume: 5 },
    ]);
    const p = await rules(pair);
    assert.equal(p.tick, venue === "hyperliquid" ? "0.001" : "0.01");
    assert.equal(p.lot, "0.001");
  });
test("symbols and bucket multipliers", async () => {
  assert.equal(market("kraken", "BTC/USD").symbol, "XBTUSD");
  assert.equal(market("gateio", "ETHUSDT").symbol, "ETH_USDT");
  assert.throws(() => market("bybit", "../btc"));
  hyperMetadata();
  nock("https://api.hyperliquid.xyz")
    .post("/info")
    .reply(200, fixtures.hyperliquid[0]);
  const [bar] = await candles(market("hyperliquid", "PEPE"), "1h");
  assert.equal(bar.open, 0.1);
  assert.equal(bar.volume, 5000);
});
test("scan isolates failed venues", async () => {
  nock(/binance/)
    .get(/.*/)
    .reply(
      200,
      Array.from({ length: 10 }, (_, i) => [t + i * 3600000, ...row.slice(1)]),
    );
  nock(/bybit/).get(/.*/).reply(503);
  const [ok, fail] = await scan({ venues: ["binance", "bybit"], windows: [3] });
  assert.ok("term" in ok);
  assert.ok("error" in fail);
  await assert.rejects(scan({ windows: [0] }));
});
