import { InputError } from "./errors.js";
import { setTimeout as delay } from "node:timers/promises";
import { analyze, intervals, type Timeframe } from "./analytics.js";
import { candles, market, venues, type Venue } from "./markets.js";

export interface ScanOptions {
  venues?: readonly Venue[];
  symbols?: string[];
  timeframes?: Timeframe[];
  windows?: number[];
  limit?: number;
}
export async function scan(options: ScanOptions = {}) {
  const {
    symbols = ["BTC"],
    timeframes = ["1h"],
    windows = [10, 20, 60],
    limit = 200,
  } = options;
  const selected = [...new Set(options.venues ?? venues)];
  if (
    !selected.length ||
    selected.some((v) => !venues.includes(v)) ||
    !symbols.length ||
    !timeframes.length ||
    timeframes.some((t) => !Object.hasOwn(intervals, t)) ||
    !Number.isInteger(limit) ||
    limit < 5 ||
    limit > 300 ||
    !windows.length ||
    windows.some((w) => !Number.isInteger(w) || w < 2 || w > limit - 3)
  )
    throw new InputError("Invalid scan parameters");
  return (
    await Promise.all(
      selected.map(async (venue) => {
        const rows = [];
        for (const input of symbols)
          for (const timeframe of timeframes) {
            if (rows.length) await delay(500);
            try {
              const pair = market(venue, input);
              const now = Date.now();
              const data = await candles(pair, timeframe, limit, now);
              rows.push({
                ...pair,
                timeframe,
                ...analyze(data, timeframe, windows, now),
              });
            } catch (error) {
              const reason =
                error instanceof InputError &&
                error.message.startsWith(
                  "Insufficient contiguous closed candles ",
                )
                  ? error.message
                  : "Market unavailable or invalid response";
              rows.push({ venue, symbol: input, timeframe, error: reason });
            }
          }
        return rows;
      }),
    )
  ).flat();
}
