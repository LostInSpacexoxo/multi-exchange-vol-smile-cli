import { InputError } from "./errors.js";
import {
  mkdirSync,
  openSync,
  closeSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { Decimal } from "decimal.js";
import { caps, type Plan } from "./plan.js";
import { market, venues, type Venue } from "./markets.js";
import { signed } from "./orders.js";

const Exact = Decimal.clone({ precision: 80 });

interface RecordEntry {
  venue: Venue;
  base: string;
  quote: string;
  fingerprint: string;
  notional: string;
  orderId?: string;
}

function load(path: string): RecordEntry[] {
  if (!existsSync(path)) return [];
  const data = JSON.parse(readFileSync(path, "utf8"));
  if (
    !Array.isArray(data) ||
    data.some(
      (r) =>
        !venues.includes(r.venue) ||
        typeof r.base !== "string" ||
        !["USD", "USDT", "USDC"].includes(r.quote) ||
        !/^[a-f0-9]{64}$/.test(r.fingerprint) ||
        !/^\d+(\.\d+)?$/.test(r.notional) ||
        !(Number(r.notional) > 0) ||
        (r.orderId !== undefined &&
          (typeof r.orderId !== "string" ||
            !/^[a-zA-Z0-9_-]{1,128}$/.test(r.orderId))),
    )
  )
    throw new InputError("Invalid ownership journal");
  return data;
}

export function execution(
  dir = join(homedir(), ".multi-exchange-vol-smile"),
  env = process.env,
) {
  const path = join(dir, "orders.json");
  async function locked<T>(
    run: (entries: RecordEntry[], save: () => void) => Promise<T>,
  ) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const lock = path + ".lock";
    const fd = openSync(lock, "wx", 0o600);
    try {
      const entries = load(path);
      return await run(entries, () => {
        const temp = path + ".tmp";
        writeFileSync(temp, JSON.stringify(entries) + "\n", {
          mode: 0o600,
          flag: "wx",
        });
        renameSync(temp, path);
      });
    } finally {
      closeSync(fd);
      unlinkSync(lock);
    }
  }

  return {
    async place(p: Plan, live = false) {
      if (live !== true) return { mode: "dry-run", ...p };
      const amount = new Exact(p.price).mul(p.size);
      if (
        !amount.isFinite() ||
        !(+p.price > 0) ||
        !(+p.size > 0) ||
        !amount.eq(p.notional) ||
        amount.lte(0) ||
        amount.gt(caps.perOrder)
      )
        throw new InputError("Invalid order or per-order cap exceeded");
      const broker = signed(p, env);
      return locked(async (entries, save) => {
        if (entries.length >= caps.open)
          throw new InputError("Open order cap exceeded");
        const total = entries.reduce((sum, r) => sum.plus(r.notional), amount);
        if (total.gt(caps.total))
          throw new InputError("Total notional cap exceeded");
        const entry: RecordEntry = {
          venue: p.venue,
          base: p.base,
          quote: p.quote,
          notional: p.notional,
          fingerprint: broker.fingerprint,
        };
        // Reserve before signing. An ambiguous timeout must never release capacity.
        entries.push(entry);
        save();
        try {
          entry.orderId = await broker.submit(p);
          save();
          return { mode: "submitted", ...p, orderId: entry.orderId };
        } catch {
          throw new InputError(
            "Submission unconfirmed. Reconcile reservation before retrying",
          );
        }
      });
    },
    async cancel(venue: Venue, orderId: string, live = false) {
      const find = (entries: RecordEntry[]) => {
        const matches = entries.filter(
          (x) => x.venue === venue && x.orderId === orderId,
        );
        if (!orderId || matches.length !== 1)
          throw new InputError("No unique owned order");
        return matches[0];
      };
      if (live !== true) {
        find(load(path));
        return { mode: "dry-run", venue, orderId };
      }
      return locked(async (entries, save) => {
        const entry = find(entries);
        const pair = market(venue, entry.base + "/" + entry.quote);
        const broker = signed(pair, env);
        if (entry.fingerprint !== broker.fingerprint)
          throw new InputError("Order belongs to another account");
        const accepted = await broker.cancel(orderId).catch(() => false);
        await delay(500);
        const closed = await broker.closed(orderId).catch(() => false);
        if (!closed)
          throw new InputError("Closure unconfirmed. Reservation retained");
        entries.splice(entries.indexOf(entry), 1);
        save();
        return { mode: "closed", venue, orderId, cancelAccepted: accepted };
      });
    },
  };
}
