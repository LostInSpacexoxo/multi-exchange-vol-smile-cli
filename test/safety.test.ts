import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import nock from "nock";
import "./mock.js";
import { execution } from "../src/journal.js";
import { market } from "../src/markets.js";
import { template, plan } from "../src/plan.js";

const pair = market("binance", "BTC");
const filters = { tick: "0.05", lot: "0.01" };
const target = { side: "buy", equity: 500, target: 0.2 } as const;
const order = (equity = 500) =>
  template(pair, filters, { ...target, equity }, 100, 0.2, 1);
const dirs: string[] = [];
function setup() {
  const dir = mkdtempSync(join(tmpdir(), "vol-"));
  dirs.push(dir);
  const env = {
    BINANCE_API_KEY: randomUUID(),
    BINANCE_API_SECRET: randomUUID(),
  };
  return { dir, env, client: execution(dir, env) };
}
test.afterEach(() => {
  nock.cleanAll();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true });
});
function submit(orderId = 123) {
  return nock(/binance/)
    .post(/.*/)
    .reply(200, { orderId });
}

test("risk sizing, tick, lot and contract conversion", () => {
  const buy = template(pair, filters, target, 100.047, 0.4, 1.01);
  assert.equal(buy.price, "100");
  assert.equal(buy.size, "2.5");
  assert.equal(buy.stop, "97.95");
  assert.equal(buy.takeProfit, "104.05");
  const sell = template(
    pair,
    filters,
    { side: "sell", risk: 100, target: 0.2 },
    100.051,
    0.4,
    1,
  );
  assert.equal(sell.price, "100.1");
  assert.equal(sell.size, "0.49");
  assert.equal(sell.stop, "102.1");
  const contract = template(
    market("hyperliquid", "PEPE"),
    { tick: "0.000001", lot: "1" },
    target,
    0.00001234567,
    0.5,
    0.000001,
  );
  assert.equal(contract.price, "0.012345");
  assert.equal(+contract.baseSize, +contract.size * 1000);
  assert.throws(() => order(1001), /cap/);
  assert.throws(() => order(0));
  assert.throws(() => order(NaN));
  assert.throws(() => template(pair, filters, target, 100, 0, 1));
  assert.throws(() =>
    template(pair, filters, { ...target, risk: 1 }, 100, 0.5, 1),
  );
});

test("invalid inputs fail before network", async () => {
  for (const target of [-1, 0, NaN, Infinity])
    await assert.rejects(
      plan({ venue: "htx", symbol: "BTC", side: "buy", target, equity: 1 }),
    );
});
test("dry-run is default and live requires credentials", async () => {
  const { dir } = setup();
  const client = execution(dir, {});
  assert.equal((await client.place(order())).mode, "dry-run");
  await assert.rejects(client.place(order(), true), /Missing/);
  await assert.rejects(client.cancel("binance", "123", true), /owned/);
});
test("ownership, account binding, lock, terminal confirmation and replay protection", async () => {
  const { dir, client, env } = setup();
  const request = submit();
  const pending = client.place(order(), true);
  await assert.rejects(client.place(order(), true), /EEXIST/);
  await pending;
  request.done();
  const journal = readFileSync(join(dir, "orders.json"), "utf8");
  for (const value of Object.values(env)) assert.ok(!journal.includes(value));
  await assert.rejects(client.cancel("binance", "456", true), /owned/);
  await assert.rejects(client.cancel("bybit", "123", true), /owned/);
  await assert.rejects(
    execution(dir, setup().env).cancel("binance", "123", true),
    /another account/,
  );
  assert.equal((await client.cancel("binance", "123")).mode, "dry-run");
  for (const status of ["NEW", "CANCELED"]) {
    const scope = nock(/binance/)
      .delete(/.*orderId=123.*/)
      .reply(200, { orderId: 123 })
      .get(/.*orderId=123.*/)
      .reply(200, { orderId: 123, status });
    const op = client.cancel("binance", "123", true);
    if (status === "NEW") await assert.rejects(op, /retained/);
    else assert.equal((await op).mode, "closed");
    scope.done();
  }
  await assert.rejects(client.cancel("binance", "123", true), /owned/);
});
test("hard count and aggregate notional caps including ambiguous submissions", async () => {
  for (const [count, amount, pattern] of [
    [5, 10, /Open/],
    [2, 1000, /Total/],
  ] as const) {
    const { client } = setup();
    for (let i = 0; i < count; i++) {
      if (i === 0) {
        nock(/binance/)
          .post(/.*/)
          .reply(503);
        await assert.rejects(client.place(order(amount), true), /unconfirmed/);
      } else {
        submit(i);
        await client.place(order(amount), true);
      }
    }
    await assert.rejects(client.place(order(amount), true), pattern);
    await assert.rejects(
      client.place({ ...order(), notional: "1" }, true),
      /Invalid/,
    );
  }
});
