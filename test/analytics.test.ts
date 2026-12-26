import test from "node:test";
import assert from "node:assert/strict";
import {
  analyze,
  cleanCandles,
  estimate,
  regime,
  intervals,
} from "../src/analytics.js";

const hour = intervals["1h"];
export const bars = Array.from({ length: 80 }, (_, i) => ({
  time: i * hour,
  open: 100,
  high: 104,
  low: 98,
  close: 100 + (i % 4),
  volume: 1,
}));

test("closed, sorted, contiguous tail with explicit data issues", () => {
  const input = bars.slice(0, 8);
  input[1] = { ...input[1], high: 50 };
  input[6] = { ...input[6], volume: 0 };
  input.splice(3, 1);
  const { candles, issues } = cleanCandles(
    [...input.reverse(), bars[4]],
    "1h",
    7 * hour,
  );
  assert.deepEqual(
    candles.map((b) => b.time / hour),
    [4, 5, 6],
  );
  assert.deepEqual(issues, {
    invalid: 1,
    gaps: 2,
    duplicate: 1,
    zeroVolume: 1,
    incomplete: 1,
  });
});

test("two-return estimates use log prices, sample variance and 365 days", () => {
  const values = estimate(
    bars.slice(0, 3).map((b, i) => ({ ...b, time: i * intervals["1d"] })),
    "1d",
  );
  const a = Math.log(101 / 100),
    b = Math.log(102 / 101);
  const near = (x: number, y: number) => assert.ok(Math.abs(x - y) < 1e-10);
  const hl = Math.log(104 / 98) ** 2;
  near(values.close, Math.abs(a - b) * Math.sqrt(365 / 2));
  near(values.parkinson, Math.sqrt((365 * hl) / (4 * Math.log(2))));
  near(
    values.garmanKlass,
    Math.sqrt(
      365 *
        (hl / 2 - ((2 * Math.log(2) - 1) * (a * a + Math.log(1.02) ** 2)) / 2),
    ),
  );
  const rs =
    [101, 102].reduce(
      (s, c) =>
        s +
        Math.log(1.04) * Math.log(104 / c) +
        Math.log(0.98) * Math.log(98 / c),
      0,
    ) / 2;
  near(values.rogersSatchell, Math.sqrt(365 * rs));
  const k = 0.34 / 4.34;
  near(
    values.yangZhang,
    Math.sqrt(365 * ((a * a) / 2 + (k * b * b) / 2 + (1 - k) * rs)),
  );
  near(values.ewma, Math.sqrt(365 * (0.94 * a * a + 0.06 * b * b)));
  assert.equal(values.atr, 6);
});

test("rolling regime, term structure and insufficient history", () => {
  assert.deepEqual([0.19, 0.2, 0.79, 0.8, 0.95].map(regime), [
    "low",
    "normal",
    "normal",
    "high",
    "extreme",
  ]);
  const result = analyze(bars, "1h", [5, 10], 80 * hour);
  assert.deepEqual(
    result.term.map((x) => x.window),
    [5, 10],
  );
  assert.ok(result.volOfVol > 0);
  assert.throws(() => analyze(bars, "1h", [80], 80 * hour));
  assert.throws(() => analyze(bars, "1h", [1], 80 * hour));
});
