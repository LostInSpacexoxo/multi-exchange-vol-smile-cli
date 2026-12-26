import { scan } from "../src/scan.js";
import { market, rules, venues } from "../src/markets.js";

if (process.env.RUN_LIVE_TESTS !== "1") {
  console.error("Set RUN_LIVE_TESTS=1 to enable public network checks");
  process.exit(1);
}
const rows = await scan();
for (const venue of venues) {
  const row = rows.find((x) => x.venue === venue);
  try {
    const { tick, lot } = await rules(market(venue, "BTC"));
    if (
      !row ||
      !("term" in row) ||
      !row.term?.every((x) => Number.isFinite(x.close) && x.close > 0) ||
      !(+tick > 0 && +lot > 0)
    )
      throw new Error();
    console.log(venue, "OK");
  } catch {
    console.error(venue, "public data check failed");
    process.exitCode = 1;
  }
}
