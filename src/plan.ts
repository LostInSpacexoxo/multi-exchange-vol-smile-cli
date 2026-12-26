import { InputError } from "./errors.js";
import { Decimal } from "decimal.js";
import { analyze, intervals, type Timeframe } from "./analytics.js";
import {
  candles,
  market,
  rules,
  type Market,
  type Rules,
  type Venue,
} from "./markets.js";
import type { Limit } from "./orders.js";

const D = Decimal.clone({ precision: 60 });
export const caps = Object.freeze({ perOrder: 1000, total: 2500, open: 5 });
export interface Target {
  side: Limit["side"];
  equity?: number;
  risk?: number;
  target: number;
}
export interface Plan extends Limit, Market {
  baseSize: string;
  stop: string;
  takeProfit: string;
  notional: string;
  volatility: number;
}
function validate(t: Target) {
  if (
    !["buy", "sell"].includes(t.side) ||
    (t.equity === undefined) === (t.risk === undefined) ||
    ![t.target, t.equity ?? t.risk].every(
      (x) => typeof x === "number" && Number.isFinite(x) && x > 0,
    )
  )
    throw new InputError(
      "Provide buy or sell, a positive target and exactly one positive equity or risk budget",
    );
}

/** Input prices are per base unit. Output prices and size are venue-native. */
export function template(
  pair: Market,
  filters: Rules,
  t: Target,
  price: number,
  volatility: number,
  atr: number,
): Plan {
  validate(t);
  if (
    ![price, volatility, atr, pair.multiplier].every(
      (x) => Number.isFinite(x) && x > 0,
    )
  )
    throw new InputError("Need positive price, volatility, ATR and multiplier");
  const tick = new D(filters.tick),
    lot = new D(filters.lot);
  if (!tick.isFinite() || !lot.isFinite() || tick.lte(0) || lot.lte(0))
    throw new InputError("Invalid trading increments");
  const buy = t.side === "buy";
  function rounded(p: Decimal, down: boolean) {
    // Perpetual prices also have a five-significant-figure limit, except integers.
    const step =
      pair.venue === "hyperliquid"
        ? D.max(tick, D.min(1, new D(10).pow(p.e - 4)))
        : tick;
    return p
      .div(step)
      .toDecimalPlaces(0, down ? D.ROUND_FLOOR : D.ROUND_CEIL)
      .mul(step);
  }
  const entry = rounded(new D(price).mul(pair.multiplier), buy);
  const distance = new D(atr).mul(pair.multiplier).mul(buy ? 2 : -2);
  const stop = rounded(entry.minus(distance), buy);
  const take = rounded(entry.plus(distance.mul(2)), !buy);
  if (D.min(entry, stop, take).lte(0))
    throw new InputError("Invalid price levels");
  const budget = new D((t.equity ?? t.risk)!);
  let units = budget.mul(t.target).div(volatility).div(entry);
  if (t.risk !== undefined)
    units = D.min(units, budget.div(entry.minus(stop).abs()));
  const size = units.div(lot).floor().mul(lot);
  const notional = entry.mul(size);
  if (!notional.isFinite() || notional.gt(caps.perOrder))
    throw new InputError("Per-order notional cap exceeded");
  if (
    size.lte(0) ||
    size.lt(filters.minSize ?? 0) ||
    notional.lt(filters.minCost ?? 0)
  )
    throw new InputError("Below venue minimum");
  return {
    ...pair,
    side: t.side,
    volatility,
    price: entry.toFixed(),
    size: size.toFixed(),
    baseSize: size.mul(pair.multiplier).toFixed(),
    notional: notional.toFixed(),
    stop: stop.toFixed(),
    takeProfit: take.toFixed(),
  };
}

export interface PlanOptions extends Target {
  venue: Venue;
  symbol: string;
  timeframe?: Timeframe;
  window?: number;
}
export async function plan(options: PlanOptions) {
  validate(options);
  const pair = market(options.venue, options.symbol);
  const { timeframe = "1h", window = 20 } = options;
  if (
    !Object.hasOwn(intervals, timeframe) ||
    !Number.isInteger(window) ||
    window < 2 ||
    window > 297
  )
    throw new InputError("Invalid plan timeframe or window");
  const now = Date.now();
  const bars = await candles(pair, timeframe, Math.max(100, window + 3), now);
  const data = analyze(bars, timeframe, [window], now);
  if (now - data.time >= 2 * intervals[timeframe])
    throw new InputError("Stale candles");
  const filters = await rules(pair);
  return template(
    pair,
    filters,
    options,
    data.price,
    data.term[0].close,
    data.term[0].atr,
  );
}
