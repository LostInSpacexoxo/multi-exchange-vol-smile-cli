import test from "node:test";
import assert from "node:assert/strict";
import nock from "nock";
import { randomUUID } from "node:crypto";
import { homedir, tmpdir } from "node:os";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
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
function fixtures(t: test.TestContext, scans = 0) {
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
    .times(1 + scans)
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
}

const planArgs = [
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
];
test("real CLI formatting on deterministic scan and dry-run plan fixtures", async (t) => {
  fixtures(t, 1);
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
  const result = await invoke(...planArgs);
  assert.equal(result.status, 0);
  assert.match(result.out, /dry-run/);
  assert.ok(nock.isDone());
  if (process.env.SHOW_FIXTURE) console.log(result.out);
});

test("only explicit live intent submits and cancels via the SDK", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "vol-cli-"));
  const original = new Map(
    ["HOME", "USERPROFILE", "BINANCE_API_KEY", "BINANCE_API_SECRET"].map(
      (name) => [name, process.env[name]],
    ),
  );
  t.after(() => {
    for (const [name, value] of original) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    rmSync(dir, { recursive: true });
    nock.cleanAll();
  });
  process.env.HOME = dir;
  process.env.USERPROFILE = dir;
  delete process.env.BINANCE_API_KEY;
  delete process.env.BINANCE_API_SECRET;
  assert.equal(homedir(), dir);
  assert.match(
    (await invoke(...planArgs, "--live")).err,
    /Missing BINANCE_API_KEY/,
  );
  process.env.BINANCE_API_KEY = randomUUID();
  process.env.BINANCE_API_SECRET = randomUUID();
  fixtures(t);
  nock(/binance/)
    .post(/order/)
    .reply(200, { orderId: 123 });
  const result = await invoke(...planArgs, "--live", "--format", "json");
  assert.equal(result.status, 0);
  assert.equal(JSON.parse(result.out)[0].orderId, "123");
  assert.ok(!result.out.includes(process.env.BINANCE_API_KEY));
  const cancel = ["cancel", "--venue", "binance", "--order-id", "123"];
  assert.match((await invoke(...cancel)).out, /dry-run/);
  nock(/binance/)
    .delete(/order/)
    .reply(200, { orderId: 123 })
    .get(/order/)
    .reply(200, { orderId: 123, status: "CANCELED" });
  assert.match((await invoke(...cancel, "--live")).out, /closed/);
  assert.equal((await invoke(...cancel, "--live")).status, 1);
  assert.ok(nock.isDone());
});
