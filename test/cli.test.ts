import test from "node:test";
import assert from "node:assert/strict";
import nock from "nock";
import "./mock.js";
import { run } from "../src/command.js";
import { formatRows } from "../src/output.js";

async function invoke(...args: string[]) {
  const stdout: string[] = [],
    stderr: string[] = [];
  const status = await run(
    args,
    (x) => stdout.push(x),
    (x) => stderr.push(x),
  );
  return { status, out: stdout.join("\n"), err: stderr.join("\n") };
}

test("CSV escapes formula prefixes, leading whitespace, quotes and newlines", () => {
  const text = formatRows(
    [{ x: "=1", y: "   +2", z: "-3", w: "@calc", a: 'x,"y"\n', b: "\tcmd" }],
    "csv",
  );
  assert.equal(
    text.split("\r\n")[1],
    `"'=1","'   +2","'-3","'@calc","x,""y""\n","'\tcmd"`,
  );
});

test("help, invalid flags and live Hyperliquid disclosure before errors", async () => {
  assert.match((await invoke("--help")).out, /dry-run/);
  for (const args of [
    ["scan", "--live"],
    ["plan", "--live=false"],
    ["plan", "--live", "--live"],
    ["scan", "--timeframes", "0"],
    ["plan", "--side", "long"],
  ])
    assert.equal((await invoke(...args)).status, 1);
  for (const command of ["plan", "cancel"]) {
    const result = await invoke(command, "--venue", "hyperliquid", "--live");
    assert.match(result.err, /SIEBLY.*0.1% builder-fee approval/);
    assert.equal(result.status, 1);
  }
});
test("real CLI formatting on deterministic scan and dry-run plan fixtures", async (t) => {
  const hour = 3600000;
  const now = 1700002800000;
  t.mock.method(Date, "now", () => now);
  const rows = Array.from({ length: 80 }, (_, i) => [
    now + (i - 80) * hour,
    100,
    104,
    98,
    100 + (i % 4),
    1,
  ]);
  nock(/binance/)
    .get(/klines/)
    .twice()
    .reply(200, rows);
  nock(/binance/)
    .get(/exchangeInfo/)
    .reply(200, {
      symbols: [
        {
          filters: [
            { filterType: "PRICE_FILTER", tickSize: "0.01" },
            { filterType: "LOT_SIZE", stepSize: "0.001", minQty: "0.001" },
          ],
        },
      ],
    });
  const scan = await invoke(
    "scan",
    "--venues",
    "binance",
    "--windows",
    "10,20",
    "--format",
    "json",
  );
  assert.equal(scan.status, 0);
  assert.deepEqual(
    JSON.parse(scan.out).map((p: { window: number }) => p.window),
    [10, 20],
  );
  const result = await invoke(
    "plan",
    "--venue",
    "binance",
    "--symbol",
    "BTC",
    "--side",
    "buy",
    "--equity",
    "500",
    "--target",
    "0.2",
  );
  assert.equal(result.status, 0);
  assert.match(result.out, /dry-run/);
  assert.ok(nock.isDone());
  if (process.env.SHOW_FIXTURE) console.log(result.out);
});
