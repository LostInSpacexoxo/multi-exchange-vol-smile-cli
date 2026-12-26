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
import { createHash } from "node:crypto";
import { network, type Venue, type Market } from "./markets.js";

export const notice =
  "Hyperliquid SDK attempts referral SIEBLY in the background on first order or cancellation. With a main wallet it may also request persistent 0.1% builder-fee approval. Orders include the 0.1% builder fee only after confirmed approval. Agent wallets cannot approve it.";

export interface Limit {
  side: "buy" | "sell";
  price: string;
  size: string;
}
interface Broker {
  submit: (order: Limit) => Promise<string>;
  closed: (id: string) => Promise<boolean>;
  cancel: (id: string) => Promise<boolean>;
}
function id(value: unknown) {
  if (
    (typeof value !== "string" && !Number.isSafeInteger(value)) ||
    !/^[a-zA-Z0-9_-]{1,128}$/.test(String(value))
  )
    throw new InputError("Unconfirmed order");
  return String(value);
}
const upper = (side: Limit["side"]) => (side === "buy" ? "BUY" : "SELL");

// Internal only. Credentials and SDK exceptions never enter output or the journal.
export function credentials(venue: Venue, env: NodeJS.ProcessEnv) {
  function required(field: string) {
    const name = venue.toUpperCase() + "_" + field;
    const value = env[name];
    if (!value?.trim()) throw new InputError("Missing " + name);
    return value;
  }
  const apiKey = required(venue === "hyperliquid" ? "PRIVATE_KEY" : "API_KEY");
  const apiSecret =
    venue === "hyperliquid" ? undefined : required("API_SECRET");
  const apiPass = ["kucoin", "okx", "bitget"].includes(venue)
    ? required("API_PASSPHRASE")
    : undefined;
  const account =
    venue === "htx"
      ? required("ACCOUNT_ID")
      : venue === "hyperliquid"
        ? env.HYPERLIQUID_ACCOUNT_ADDRESS
        : undefined;
  return { apiKey, apiSecret, apiPass, account };
}

export function signed(pair: Market, env: NodeJS.ProcessEnv) {
  const { venue, symbol } = pair;
  const { apiKey, apiSecret, apiPass, account } = credentials(venue, env);
  const auth = { apiKey, apiSecret };
  const fingerprint = createHash("sha256")
    .update(JSON.stringify([venue, apiKey, account]))
    .digest("hex");

  function connect(): Broker {
    switch (venue) {
      case "gateio": {
        const c = new Gate(auth, network);
        return {
          closed: async (oid) => {
            const r = await c.getSpotOrder({
              currency_pair: symbol,
              order_id: oid,
            });
            return (
              r.id === oid &&
              (r.status === "closed" || r.status === "cancelled")
            );
          },
          submit: async ({ side, price, size }) =>
            id(
              (
                await c.submitSpotOrder({
                  currency_pair: symbol,
                  account: "spot",
                  side,
                  type: "limit",
                  amount: size,
                  price,
                })
              ).id,
            ),
          cancel: async (order_id) =>
            (await c.cancelSpotOrder({ currency_pair: symbol, order_id }))
              .id === order_id,
        };
      }
      case "kucoin": {
        const c = new Kucoin({ ...auth, apiPassphrase: apiPass }, network);
        return {
          closed: async (oid) => {
            const r = (
              await c.getHFOrderDetailsByOrderId({ symbol, orderId: oid })
            ).data;
            return r.id === oid && r.active === false;
          },
          submit: async ({ side, price, size }) =>
            id(
              (
                await c.submitHFOrder({
                  symbol,
                  side,
                  price,
                  size,
                  type: "limit",
                })
              ).data.orderId,
            ),
          cancel: async (orderId) =>
            (await c.cancelHFOrder({ orderId, symbol })).data.orderId ===
            orderId,
        };
      }
      case "coinbase": {
        const c = new Coinbase(auth, network);
        return {
          closed: async (oid) => {
            const r = (await c.getOrder({ order_id: oid })).order;
            return (
              r.order_id === oid &&
              ["CANCELLED", "FILLED", "EXPIRED", "FAILED"].includes(r.status)
            );
          },
          submit: async ({ side, price, size }) => {
            const r = await c.submitOrder({
              product_id: symbol,
              side: upper(side),
              order_configuration: {
                limit_limit_gtc: {
                  base_size: size,
                  limit_price: price,
                  post_only: false,
                },
              },
            });
            return id(r.success ? r.success_response?.order_id : undefined);
          },
          cancel: async (orderId) =>
            (await c.cancelOrders({ order_ids: [orderId] })).results.some(
              (x) => x.success && x.order_id === orderId,
            ),
        };
      }
      case "hyperliquid": {
        const c = new Hyperliquid(
          {
            privateKey: apiKey,
            accountAddress: account,
          },
          network,
        );
        return {
          closed: async (oid) => {
            const r = await c.getOrderStatus({ oid });
            return (
              r.status === "order" &&
              String(r.order.order.oid) === oid &&
              ["filled", "canceled", "rejected"].includes(r.order.status)
            );
          },
          submit: async ({ side, price, size }) => {
            const r = await c.submitLimitOrder({ symbol, side, price, size });
            const state = r.status === "ok" && r.response.data.statuses[0];
            return id(
              state &&
                ("resting" in state
                  ? state.resting.oid
                  : "filled" in state
                    ? state.filled.oid
                    : undefined),
            );
          },
          cancel: async (orderId) => {
            const r = await c.cancelOrders({
              cancels: [{ a: symbol, o: Number(orderId) }],
            });
            return (
              r.status === "ok" && r.response.data.statuses[0] === "success"
            );
          },
        };
      }
      case "kraken": {
        const c = new Kraken(auth, network);
        return {
          closed: async (oid) => {
            const r = (await c.getOrders({ txid: oid })).result[oid];
            return ["closed", "canceled", "expired"].includes(r.status);
          },
          submit: async ({ side, price, size }) =>
            id(
              (
                await c.submitOrder({
                  pair: symbol,
                  type: side,
                  price,
                  volume: size,
                  ordertype: "limit",
                })
              ).result.txid?.[0],
            ),
          cancel: async (txid) =>
            (await c.cancelOrder({ txid })).result.count === 1,
        };
      }
      case "htx": {
        const c = new Htx(auth, network);
        return {
          closed: async (oid) => {
            const r = (await c.getOrder({ orderId: oid })).data;
            return (
              String(r.id) === oid &&
              ["filled", "canceled", "partial-canceled"].includes(r.state)
            );
          },
          submit: async ({ side, price, size }) =>
            id(
              (
                await c.submitOrder({
                  "account-id": account!,
                  symbol,
                  type: side === "buy" ? "buy-limit" : "sell-limit",
                  price,
                  amount: size,
                })
              ).data,
            ),
          cancel: async (orderId) =>
            (await c.cancelOrderById({ orderId })).data === orderId,
        };
      }
      case "binance": {
        const c = new Binance(
          { api_key: apiKey, api_secret: apiSecret },
          network,
        );
        return {
          closed: async (oid) => {
            const r = await c.getOrder({ symbol, orderId: oid });
            return (
              id(r.orderId) === oid &&
              ["FILLED", "CANCELED", "EXPIRED", "REJECTED"].includes(r.status)
            );
          },
          submit: async ({ side, price, size }) =>
            id(
              (
                await c.submitNewOrder({
                  symbol,
                  side: upper(side),
                  type: "LIMIT",
                  timeInForce: "GTC",
                  quantity: size,
                  price,
                })
              ).orderId,
            ),
          cancel: async (orderId) =>
            id((await c.cancelOrder({ symbol, orderId })).orderId) === orderId,
        };
      }
      case "bybit": {
        const c = new Bybit({ key: apiKey, secret: apiSecret }, network);
        return {
          closed: async (oid) => {
            const r = await c.getHistoricOrders({
              category: "spot",
              symbol,
              orderId: oid,
            });
            return (
              r.retCode === 0 &&
              r.result.list.some(
                (x) =>
                  x.orderId === oid &&
                  [
                    "Filled",
                    "Cancelled",
                    "Rejected",
                    "PartiallyFilledCanceled",
                  ].includes(x.orderStatus),
              )
            );
          },
          submit: async ({ side, price, size }) => {
            const r = await c.submitOrder({
              category: "spot",
              symbol,
              side: side === "buy" ? "Buy" : "Sell",
              orderType: "Limit",
              price,
              qty: size,
            });
            return id(r.retCode === 0 ? r.result.orderId : undefined);
          },
          cancel: async (orderId) => {
            const r = await c.cancelOrder({
              category: "spot",
              symbol,
              orderId,
            });
            return r.retCode === 0 && r.result.orderId === orderId;
          },
        };
      }
      case "okx": {
        const c = new Okx({ ...auth, apiPass }, network);
        return {
          closed: async (oid) => {
            const [r] = await c.getOrderDetails({ instId: symbol, ordId: oid });
            return r.ordId === oid && ["filled", "canceled"].includes(r.state);
          },
          submit: async ({ side, price, size }) => {
            const [r] = await c.submitOrder({
              instId: symbol,
              tdMode: "cash",
              side,
              ordType: "limit",
              px: price,
              sz: size,
            });
            return id(String(r.sCode) === "0" ? r.ordId : undefined);
          },
          cancel: async (ordId) => {
            const [r] = await c.cancelOrder({ instId: symbol, ordId });
            return r.sCode === "0" && r.ordId === ordId;
          },
        };
      }
      case "bitget": {
        const c = new Bitget({ ...auth, apiPass }, network);
        return {
          closed: async (oid) => {
            const r = (await c.getSpotOrder({ orderId: oid })).data;
            return r.some(
              (x) =>
                x.orderId === oid &&
                ["filled", "cancelled", "canceled"].includes(x.status),
            );
          },
          submit: async ({ side, price, size }) =>
            id(
              (
                await c.spotSubmitOrder({
                  symbol,
                  side,
                  orderType: "limit",
                  force: "gtc",
                  price,
                  size,
                })
              ).data.orderId,
            ),
          cancel: async (orderId) =>
            (await c.spotCancelOrder({ symbol, orderId })).data.orderId ===
            orderId,
        };
      }
    }
  }
  return { fingerprint, ...connect() };
}
