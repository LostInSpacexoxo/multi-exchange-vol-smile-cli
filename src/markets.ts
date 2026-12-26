import { InputError } from "./errors.js";
import { RestClient as Gate } from "gateio-api";
import { SpotClient as Kucoin } from "kucoin-api";
import { CBAdvancedTradeClient as Coinbase } from "coinbase-api";
import { RestClient as Hyperliquid } from "@siebly/hyperliquid-api";
import { SpotClient as Kraken } from "@siebly/kraken-api";
import { SpotClient as Htx } from "@siebly/htx-api";
import { MainClient as Binance } from "binance";
import { RestClientV5 as Bybit } from "bybit-api";
import { RestClient as Okx } from "okx-api";
import { RestClientV2 as Bitget } from "bitget-api";
import { intervals, type Candle, type Timeframe } from "./analytics.js";

export const venues = [
  "gateio",
  "kucoin",
  "coinbase",
  "hyperliquid",
  "kraken",
  "htx",
  "binance",
  "bybit",
  "okx",
  "bitget",
] as const;
export type Venue = (typeof venues)[number];
export const network = { timeout: 15000 };

export const symbolPattern = /^([A-Z0-9]{1,14}?)(?:[-/_]?(USDT|USDC|USD))?$/i;
export function market(venue: Venue, input: string) {
  if (!venues.includes(venue)) throw new InputError("Invalid venue");
  const match = symbolPattern.exec(input.toUpperCase());
  if (!match) throw new InputError("Invalid symbol");
  const base = match[1] === "XBT" ? "BTC" : match[1];
  const quote =
    match[2] ??
    (["coinbase", "kraken", "hyperliquid"].includes(venue) ? "USD" : "USDT");
  if (base === quote || (venue === "hyperliquid" && quote !== "USD"))
    throw new InputError("Unsupported pair");
  let symbol = base + quote;
  let multiplier = 1;
  switch (venue) {
    case "gateio":
      symbol = base + "_" + quote;
      break;
    case "coinbase":
    case "okx":
    case "kucoin":
      symbol = base + "-" + quote;
      break;
    case "kraken":
      symbol = (base === "BTC" ? "XBT" : base) + quote;
      break;
    case "htx":
      symbol = symbol.toLowerCase();
      break;
    case "hyperliquid":
      multiplier = ["PEPE", "SHIB", "BONK", "FLOKI", "LUNC"].includes(base)
        ? 1000
        : 1;
      symbol = multiplier === 1 ? base : "k" + base;
  }
  return { venue, base, quote, symbol, multiplier };
}
export type Market = ReturnType<typeof market>;
export interface Rules {
  tick: string;
  lot: string;
  minSize?: string;
  minCost?: string;
}
function increment(d?: number | string) {
  if (d == null || !Number.isInteger(+d) || +d < 0 || +d > 20)
    throw new InputError("Missing precision");
  return (10 ** -Number(d)).toFixed(Number(d));
}

export async function rules({ venue, symbol }: Market): Promise<Rules> {
  switch (venue) {
    case "gateio": {
      const p = await new Gate({}, network).getSpotCurrencyPair({
        currency_pair: symbol,
      });
      return {
        tick: increment(p.precision),
        lot: increment(p.amount_precision),
        minSize: p.min_base_amount,
        minCost: p.min_quote_amount,
      };
    }
    case "kucoin": {
      const { data: p } = await new Kucoin({}, network).getSymbol({ symbol });
      return {
        tick: p.priceIncrement,
        lot: p.baseIncrement,
        minSize: p.baseMinSize,
        minCost: p.minFunds,
      };
    }
    case "coinbase": {
      const p = await new Coinbase({}, network).getPublicProduct({
        product_id: symbol,
      });
      return {
        tick: p.price_increment || p.quote_increment,
        lot: p.base_increment,
        minSize: p.base_min_size,
        minCost: p.quote_min_size,
      };
    }
    case "hyperliquid": {
      const p = (
        await new Hyperliquid({}, network).getPerpMetadata()
      ).universe.find((x) => x.name === symbol && !x.isDelisted);
      if (!p) throw new InputError("Unknown perpetual");
      return {
        tick: increment(6 - p.szDecimals),
        lot: increment(p.szDecimals),
        minCost: "10",
      };
    }
    case "kraken": {
      const p = Object.values(
        (await new Kraken({}, network).getAssetPairs({ pair: symbol })).result,
      )[0];
      return {
        tick: p.tick_size ?? increment(p.pair_decimals),
        lot: increment(p.lot_decimals),
        minSize: p.ordermin,
        minCost: p.costmin,
      };
    }
    case "htx": {
      const p = (
        await new Htx({}, network).getMarketSymbolsSettings({ symbols: symbol })
      ).data.find((x) => x.symbol === symbol);
      return {
        tick: increment(p?.pp),
        lot: increment(p?.ap),
        minCost: p?.minov?.toString(),
      };
    }
    case "binance": {
      const filters = (
        await new Binance({}, network).getExchangeInfo({ symbol })
      ).symbols[0].filters;
      const price = filters.find((x) => x.filterType === "PRICE_FILTER");
      const lot = filters.find((x) => x.filterType === "LOT_SIZE");
      const min = filters.find(
        (x) => x.filterType === "NOTIONAL" || x.filterType === "MIN_NOTIONAL",
      );
      if (!price || !lot) throw new InputError("Missing filters");
      return {
        tick: String(price.tickSize),
        lot: String(lot.stepSize),
        minSize: String(lot.minQty),
        minCost: min?.minNotional.toString(),
      };
    }
    case "bybit": {
      const p = (
        await new Bybit({}, network).getInstrumentsInfo({
          category: "spot",
          symbol,
        })
      ).result.list[0];
      return {
        tick: p.priceFilter.tickSize,
        lot: p.lotSizeFilter.basePrecision,
        minCost: p.lotSizeFilter.minOrderAmt,
      };
    }
    case "okx": {
      const [p] = await new Okx({}, network).getInstruments({
        instId: symbol,
        instType: "SPOT",
      });
      return { tick: p.tickSz, lot: p.lotSz, minSize: p.minSz };
    }
    case "bitget": {
      const [p] = (await new Bitget({}, network).getSpotSymbolInfo({ symbol }))
        .data;
      return {
        tick: increment(p.pricePrecision),
        lot: increment(p.quantityPrecision),
        minCost: p.minTradeUSDT,
      };
    }
  }
}

const kucoinFrame = {
  "5m": "5min",
  "15m": "15min",
  "1h": "1hour",
  "4h": "4hour",
  "1d": "1day",
} as const;
const coinbaseFrame = {
  "5m": "FIVE_MINUTE",
  "15m": "FIFTEEN_MINUTE",
  "1h": "ONE_HOUR",
  "4h": "FOUR_HOUR",
  "1d": "ONE_DAY",
} as const;
const krakenFrame = {
  "5m": 5,
  "15m": 15,
  "1h": 60,
  "4h": 240,
  "1d": 1440,
} as const;
const bybitFrame = {
  "5m": "5",
  "15m": "15",
  "1h": "60",
  "4h": "240",
  "1d": "D",
} as const;
const bitgetFrame = {
  "5m": "5min",
  "15m": "15min",
  "1h": "1h",
  "4h": "4h",
  "1d": "1Dutc",
} as const;

type Field = string | number;
const numeric = (v: Field) =>
  v == null || String(v).trim() === "" ? NaN : Number(v);
export async function candles(
  { venue, symbol, multiplier }: Market,
  tf: Timeframe,
  limit = 200,
  now = Date.now(),
): Promise<Candle[]> {
  if (
    !Number.isInteger(limit) ||
    limit < 4 ||
    limit > 300 ||
    !Object.hasOwn(intervals, tf)
  )
    throw new InputError("Invalid timeframe or limit");
  const startTime = now - limit * intervals[tf];
  const startAt = Math.floor(startTime / 1000);
  const endAt = Math.floor(now / 1000);
  const bar = (
    time: Field,
    o: Field,
    h: Field,
    l: Field,
    c: Field,
    v: Field,
  ) => ({
    time: numeric(time),
    open: numeric(o) / multiplier,
    high: numeric(h) / multiplier,
    low: numeric(l) / multiplier,
    close: numeric(c) / multiplier,
    volume: numeric(v) * multiplier,
  });
  const standard = ([t, o, h, l, c, v]: Field[]) => bar(t, o, h, l, c, v);
  switch (venue) {
    case "gateio":
      return (
        await new Gate({}, network).getSpotCandles({
          currency_pair: symbol,
          interval: tf,
          limit,
        })
      ).map(([t, , c, h, l, o, v]) => bar(numeric(t) * 1000, o, h, l, c, v));
    case "kucoin":
      return (
        await new Kucoin({}, network).getKlines({
          symbol,
          type: kucoinFrame[tf],
          startAt,
          endAt,
        })
      ).data.map(([t, o, c, h, l, v]) => bar(numeric(t) * 1000, o, h, l, c, v));
    case "coinbase":
      return (
        await new Coinbase({}, network).getPublicProductCandles({
          product_id: symbol,
          start: String(startAt),
          end: String(endAt),
          granularity: coinbaseFrame[tf],
          limit,
        })
      ).candles.map((x) =>
        bar(numeric(x.start) * 1000, x.open, x.high, x.low, x.close, x.volume),
      );
    case "hyperliquid":
      return (
        await new Hyperliquid({}, network).getCandles({
          coin: symbol,
          interval: tf,
          startTime,
          endTime: now,
        })
      ).map((x) => bar(x.t, x.o, x.h, x.l, x.c, x.v));
    case "kraken": {
      const rows = Object.values(
        (
          await new Kraken({}, network).getCandles({
            pair: symbol,
            interval: krakenFrame[tf],
            since: startAt,
          })
        ).result,
      ).find(Array.isArray);
      if (!rows) throw new InputError("No candles");
      return rows.map(([t, o, h, l, c, , v]) => bar(t * 1000, o, h, l, c, v));
    }
    case "htx":
      return (
        await new Htx({}, network).getKlines({
          symbol,
          period: tf === "1h" ? "60min" : kucoinFrame[tf],
          size: limit,
        })
      ).data.map((x) =>
        bar(x.id * 1000, x.open, x.high, x.low, x.close, x.amount),
      );
    case "binance":
      return (
        await new Binance({}, network).getKlines({
          symbol,
          interval: tf,
          limit,
        })
      ).map(standard);
    case "bybit":
      return (
        await new Bybit({}, network).getKline({
          category: "spot",
          symbol,
          interval: bybitFrame[tf],
          limit,
        })
      ).result.list.map(standard);
    case "okx":
      return (
        await new Okx({}, network).getCandles({
          instId: symbol,
          bar: tf === "1d" ? "1Dutc" : tf.replace("h", "H"),
          limit: String(limit),
        })
      ).map(standard);
    case "bitget":
      return (
        await new Bitget({}, network).getSpotCandles({
          symbol,
          granularity: bitgetFrame[tf],
          limit: String(limit),
        })
      ).data.map(standard);
  }
}
