import { parseArgs } from "node:util";
import { type Timeframe } from "./analytics.js";
import { venues, type Venue } from "./markets.js";
import { scan } from "./scan.js";
import { plan } from "./plan.js";
import { notice, credentials } from "./orders.js";
import { execution } from "./journal.js";
import { formatRows } from "./output.js";
import { InputError } from "./errors.js";

export const help = `multi-exchange-vol-smile-cli 0.1.0 — realized crypto volatility

  scan [--venues binance,kraken] [--symbols BTC,ETH] [--timeframes 5m,15m,1h,4h,1d]
       [--windows 10,20,60] [--limit 200]
  plan --venue NAME --symbol BTC --side buy|sell (--equity N | --risk N)
       --target 0.20 [--timeframe 1h] [--window 20] [--live]
  cancel --venue NAME --order-id ID [--live]

All commands accept --format table|json|csv and --help.
Scan defaults to all venues, BTC, 1h. Volatility values are annual decimals.
Plan and cancel default to dry-run. --live requires environment credentials.
Only the entry limit is submitted. Stop and take-profit are references.
Venues: ${venues.join(", ")}
${notice}`;

const flags = {
  scan: ["venues", "symbols", "timeframes", "windows", "limit"],
  plan: [
    "venue",
    "symbol",
    "side",
    "equity",
    "risk",
    "target",
    "timeframe",
    "window",
    "live",
  ],
  cancel: ["venue", "order-id", "live"],
};

function parse(args: string[], allowed: string[]) {
  const options: Record<string, { type: "string" | "boolean" }> = {
    format: { type: "string" },
  };
  for (const name of allowed)
    options[name] = { type: name === "live" ? "boolean" : "string" };
  try {
    const parsed = parseArgs({ args, options, tokens: true });
    if (
      new Set(parsed.tokens.map((t) => (t.kind === "option" ? t.name : "")))
        .size !== parsed.tokens.length
    )
      throw new InputError("Duplicate flags");
    return parsed.values;
  } catch {
    throw new InputError("Invalid or duplicate option. See --help");
  }
}
function number(value: string | boolean | undefined) {
  if (
    typeof value === "string" &&
    /^\d*\.?\d+$/.test(value) &&
    Number.isFinite(Number(value))
  )
    return Number(value);
  throw new InputError("Expected a decimal number");
}

export async function run(
  argv: string[],
  out = (s: string) => console.log(s),
  warn = (s: string) => console.error(s),
) {
  if (!argv.length || argv.includes("--help") || argv.includes("-h")) {
    out(help);
    return 0;
  }
  try {
    const [command, ...args] = argv;
    if (command !== "scan" && command !== "plan" && command !== "cancel")
      throw new InputError("Unknown command. See --help");
    const values = parse(args, flags[command]);
    const live = values.live === true;
    const format = values.format ?? "table";
    if (format !== "csv" && format !== "json" && format !== "table")
      throw new InputError("Invalid output format");
    if (command === "scan") {
      const results = await scan({
        venues:
          values.venues === undefined
            ? undefined
            : (String(values.venues).split(",") as Venue[]),
        symbols:
          values.symbols === undefined
            ? undefined
            : String(values.symbols).split(","),
        timeframes:
          values.timeframes === undefined
            ? undefined
            : (String(values.timeframes).split(",") as Timeframe[]),
        windows:
          values.windows === undefined
            ? undefined
            : String(values.windows).split(",").map(number),
        limit: values.limit === undefined ? undefined : number(values.limit),
      });
      const rows: Record<string, unknown>[] = [];
      for (const row of results) {
        if (!("term" in row)) {
          rows.push(row);
          continue;
        }
        const { term, issues, ...common } = row;
        for (const point of term) rows.push({ ...common, ...point, ...issues });
      }
      out(formatRows(rows, format));
      return results.some((row) => "term" in row) ? 0 : 1;
    }
    const venue = values.venue as Venue;
    if (!venues.includes(venue))
      throw new InputError("Provide a valid --venue");
    if (live && venue === "hyperliquid") warn(notice);
    const journal = execution();
    if (command === "cancel") {
      if (!values["order-id"]) throw new InputError("Missing --order-id");
      out(
        formatRows(
          [await journal.cancel(venue, String(values["order-id"]), live)],
          format,
        ),
      );
    } else {
      const side = values.side;
      if (side !== "buy" && side !== "sell")
        throw new InputError("Invalid --side");
      if (!values.symbol) throw new InputError("Missing --symbol");
      if (live) credentials(venue, process.env);
      const order = await plan({
        venue,
        symbol: String(values.symbol),
        side,
        target: number(values.target),
        equity: values.equity === undefined ? undefined : number(values.equity),
        risk: values.risk === undefined ? undefined : number(values.risk),
        timeframe: values.timeframe as Timeframe | undefined,
        window: values.window === undefined ? undefined : number(values.window),
      });
      out(formatRows([await journal.place(order, live)], format));
    }
    return 0;
  } catch (e) {
    warn(
      e instanceof InputError
        ? e.message
        : "Request failed. Check market, credentials and journal availability",
    );
    return 1;
  }
}
