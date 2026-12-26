import nock from "nock";

process.env.NO_PROXY = "*";
nock.disableNetConnect();
export function hyperMetadata() {
  const host = nock("https://api.hyperliquid.xyz");
  host.post("/info", { type: "allPerpMetas" }).reply(200, [
    {
      universe: [
        { name: "BTC", szDecimals: 3 },
        { name: "kPEPE", szDecimals: 0 },
      ],
    },
  ]);
  host
    .post("/info", { type: "spotMeta" })
    .reply(200, { tokens: [], universe: [] });
  host.post("/info", { type: "perpDexs" }).reply(200, [null]);
}
