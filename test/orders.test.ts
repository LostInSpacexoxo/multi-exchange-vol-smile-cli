import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import nock from "nock";
import { market, venues, type Venue } from "../src/markets.js";
import { signed } from "../src/orders.js";
import { hyperMetadata } from "./mock.js";

const orderId = "123";
const responses = {
  gateio: [{ id: orderId }, { id: orderId }],
  kucoin: Array(2).fill({ code: "200000", data: { orderId } }),
  coinbase: [
    { success: true, success_response: { order_id: orderId } },
    { results: [{ success: true, order_id: orderId }] },
  ],
  kraken: [
    { error: [], result: { txid: [orderId] } },
    { error: [], result: { count: 1 } },
  ],
  htx: Array(2).fill({ status: "ok", data: orderId }),
  binance: Array(2).fill({ orderId: 123 }),
  bybit: Array(2).fill({ retCode: 0, result: { orderId } }),
  okx: Array(2).fill({
    code: "0",
    msg: "",
    data: [{ ordId: orderId, sCode: "0" }],
  }),
  bitget: Array(2).fill({ code: "00000", data: { orderId } }),
};
const order = { side: "buy", price: "100", size: "1" } as const;
const random = () => randomBytes(32).toString("base64");
function client(venue: Venue) {
  const prefix = venue.toUpperCase();
  const env = {
    [prefix + "_API_KEY"]: random(),
    [prefix + "_API_SECRET"]:
      venue === "coinbase"
        ? generateKeyPairSync("ec", { namedCurve: "prime256v1" })
            .privateKey.export({ format: "pem", type: "sec1" })
            .toString()
        : random(),
    [prefix + "_API_PASSPHRASE"]: random(),
    HTX_ACCOUNT_ID: "42",
    HYPERLIQUID_PRIVATE_KEY: "0x" + randomBytes(32).toString("hex"),
    HYPERLIQUID_ACCOUNT_ADDRESS: "0x" + randomBytes(20).toString("hex"),
  };
  return signed(market(venue, "BTC"), env);
}
test.afterEach(() => nock.cleanAll());
for (const v of venues) {
  if (v === "hyperliquid") continue;
  test(v + " signs both operations and preserves SDK attribution", async () => {
    const seen: boolean[] = [];
    for (const [i, response] of responses[v].entries()) {
      const method =
        i && ["gateio", "kucoin", "binance"].includes(v) ? "DELETE" : "POST";
      nock(/https:.*/)
        .intercept(/.*/, method)
        .reply(200, function (path, body) {
          const header = (name: string) => this.req.getHeader(name);
          const payload = decodeURIComponent(
            path +
              " " +
              (typeof body === "string" ? body : JSON.stringify(body)),
          ).replaceAll("+", " ");
          const attributed = () => {
            switch (v) {
              case "gateio":
                return (
                  header("sign") &&
                  header("x-gate-channel-id") === "gateapinode"
                );
              case "kucoin":
                return (
                  header("kc-api-sign") &&
                  header("kc-api-partner") === "NODESDK" &&
                  header("kc-api-partner-sign")
                );
              case "coinbase":
                return (
                  header("authorization") && (i || payload.includes("cbnode"))
                );
              case "kraken":
                return (
                  header("api-sign") && payload.includes("AA56 N84G TOOP ELJQ")
                );
              case "htx":
                return (
                  path.includes("Signature=") &&
                  (i || payload.includes("AA8568bd0c"))
                );
              case "binance":
                return (
                  payload.includes("signature=") &&
                  (i || payload.includes("x-C5MUFJUJ"))
                );
              case "bybit":
                return (
                  header("x-bapi-sign") &&
                  header("x-referer") === "bybitapinode"
                );
              case "okx":
                return (
                  header("ok-access-sign") &&
                  (i || payload.includes("159881cb7207BCDE"))
                );
              case "bitget":
                return (
                  header("access-sign") &&
                  header("x-channel-api-code") === "hbnni"
                );
            }
          };
          seen.push(Boolean(attributed()) && (!i || payload.includes(orderId)));
          return response;
        });
    }
    const broker = client(v);
    assert.equal(await broker.submit(order), orderId);
    assert.equal(await broker.cancel(orderId), true);
    assert.deepEqual(seen, [true, true]);
  });
}

test("Hyperliquid signs referral, attributed order and cancellation", async () => {
  hyperMetadata();
  const host = nock("https://api.hyperliquid.xyz");
  host.post("/info", (b) => b.type === "maxBuilderFee").reply(200, "100");
  const seen: string[] = [];
  host
    .post("/exchange")
    .times(3)
    .reply(200, (_path, b) => {
      const a = b.action;
      if (b.signature?.r && b.signature.s) {
        if (a.type === "setReferrer" && a.code === "SIEBLY")
          seen.push("referral");
        if (
          a.type === "order" &&
          a.builder?.f === 100 &&
          a.builder.b === "0x72f1ad41b790228c4bc4c08eb1e007bf6e4448c2"
        )
          seen.push("builder");
        if (a.type === "cancel" && a.cancels[0].o === 123) seen.push("cancel");
      }
      const statuses =
        a.type === "order" ? [{ resting: { oid: 123 } }] : ["success"];
      return { status: "ok", response: { type: a.type, data: { statuses } } };
    });
  const broker = client("hyperliquid");
  assert.equal(await broker.submit(order), orderId);
  assert.equal(await broker.cancel(orderId), true);
  assert.deepEqual(seen.sort(), ["builder", "cancel", "referral"]);
});
