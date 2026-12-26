import { InputError } from "./errors.js";
export const intervals = {
  "5m": 300000,
  "15m": 900000,
  "1h": 3600000,
  "4h": 14400000,
  "1d": 86400000,
};
export type Timeframe = keyof typeof intervals;
export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export function cleanCandles(
  input: Candle[],
  timeframe: Timeframe,
  now = Date.now(),
) {
  if (!Object.hasOwn(intervals, timeframe) || Number.isNaN(now))
    throw new InputError("Invalid timeframe or time");
  const step = intervals[timeframe];
  const issues = {
    invalid: 0,
    gaps: 0,
    duplicate: 0,
    zeroVolume: 0,
    incomplete: 0,
  };
  const candles: Candle[] = [];
  for (const bar of [...input].sort((a, b) => a.time - b.time)) {
    const { time, open, high, low, close, volume } = bar;
    if (
      !Number.isSafeInteger(time) ||
      time < 0 ||
      ![open, high, low, close, volume].every(Number.isFinite) ||
      low <= 0 ||
      low > Math.min(open, close) ||
      high < Math.max(open, close) ||
      volume < 0
    ) {
      issues.invalid++;
      continue;
    }
    if (time + step > now) {
      issues.incomplete++;
      continue;
    }
    if (volume === 0) issues.zeroVolume++;
    const prev = candles.at(-1);
    if (prev?.time === time) {
      issues.duplicate++;
      continue;
    }
    if (prev && time - prev.time !== step) {
      issues.gaps++;
      candles.length = 0;
    }
    candles.push(bar);
  }
  return { candles, issues };
}

const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
function variance(a: number[]) {
  const m = mean(a);
  return a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1);
}
const annual = (tf: Timeframe) => (365 * intervals["1d"]) / intervals[tf];

/** First bar supplies only the previous close. */
export function estimate(input: Candle[], timeframe: Timeframe) {
  const { candles, issues } = cleanCandles(input, timeframe, Infinity);
  if (
    !Object.hasOwn(intervals, timeframe) ||
    candles.length < 3 ||
    candles.length !== input.length ||
    issues.invalid
  )
    throw new InputError("Need at least three valid contiguous candles");
  const bars = candles.slice(1);
  const n = bars.length;
  const returns = bars.map((b, i) => Math.log(b.close / candles[i].close));
  const overnight = bars.map((b, i) => Math.log(b.open / candles[i].close));
  const intraday = bars.map((b) => Math.log(b.close / b.open));
  const range = mean(bars.map((b) => Math.log(b.high / b.low) ** 2));
  const rs = mean(
    bars.map(
      (b) =>
        Math.log(b.high / b.open) * Math.log(b.high / b.close) +
        Math.log(b.low / b.open) * Math.log(b.low / b.close),
    ),
  );
  const k = 0.34 / (1.34 + (n + 1) / (n - 1));
  const vol = (v: number) => Math.sqrt(Math.max(0, v) * annual(timeframe));
  return {
    window: n,
    close: vol(variance(returns)),
    parkinson: vol(range / (4 * Math.log(2))),
    garmanKlass: vol(
      range / 2 - (2 * Math.log(2) - 1) * mean(intraday.map((x) => x * x)),
    ),
    rogersSatchell: vol(rs),
    yangZhang: vol(variance(overnight) + k * variance(intraday) + (1 - k) * rs),
    ewma: vol(
      returns
        .slice(1)
        .reduce((v, x) => 0.94 * v + 0.06 * x * x, returns[0] ** 2),
    ),
    atr: mean(
      bars.map(
        (b, i) =>
          Math.max(b.high, candles[i].close) -
          Math.min(b.low, candles[i].close),
      ),
    ),
  };
}

export function regime(p: number): "low" | "normal" | "high" | "extreme" {
  if (!Number.isFinite(p) || p < 0 || p > 1)
    throw new InputError("Invalid percentile");
  return p < 0.2 ? "low" : p < 0.8 ? "normal" : p < 0.95 ? "high" : "extreme";
}

export function analyze(
  input: Candle[],
  timeframe: Timeframe,
  windows = [10, 20, 60],
  now = Date.now(),
) {
  const { candles, issues } = cleanCandles(input, timeframe, now);
  const sorted = [...new Set(windows)].sort((a, b) => a - b);
  const n = sorted[0];
  if (!n || sorted.some((w) => !Number.isInteger(w) || w < 2))
    throw new InputError("Invalid windows");
  if (candles.length <= sorted[sorted.length - 1] || candles.length < n + 2)
    throw new InputError(
      "Insufficient contiguous closed candles " + JSON.stringify(issues),
    );
  const term = sorted.map((w) => estimate(candles.slice(-w - 1), timeframe));
  const returns = candles
    .slice(1)
    .map((b, i) => Math.log(b.close / candles[i].close));
  const rolling = returns
    .slice(n - 1)
    .map((_, i) =>
      Math.sqrt(variance(returns.slice(i, i + n)) * annual(timeframe)),
    );
  const current = term[0].close;
  const percentile = mean(
    rolling.map((x) => (x < current ? 1 : x === current ? 0.5 : 0)),
  );
  const last = candles[candles.length - 1];
  return {
    time: last.time,
    price: last.close,
    term,
    volOfVol: Math.sqrt(variance(rolling)),
    percentile,
    regime: regime(percentile),
    issues,
  };
}
