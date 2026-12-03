// Synthetic copy of the vendor feed `quillon.fx_spot.5m` as a responder would have
// ingested it. Generated from scratch by a seeded generator (seed 20261215); nothing
// here is real market data. Field semantics follow CONTRACT.md section 6.
//
// The v2.3.0 release (2026-12-15T02:05:00Z) silently changed `notional` from thousands
// of USD to USD (x1000), with no rename and no flag. A responder pinned to the v2.2
// endpoint keeps receiving the old units.
import { makeRng } from "./prng.mjs";

export const FEED_ID = "quillon.fx_spot.5m";
export const FEED_SEED = 20261215;
export const PAIRS = ["EURUSD", "GBPUSD", "USDJPY", "AUDUSD", "USDCAD"];
export const V23_AT = "2026-12-15T02:05:00Z";
export const HISTORY_START = "2026-12-07T00:00:00Z";
export const HISTORY_END = "2026-12-15T09:00:00Z"; // exclusive bucket start
// A short, harmless late-publication episode before the demo day (used by staleness monitors).
export const LATE_EPISODE = { from: "2026-12-12T04:30:00Z", to: "2026-12-12T04:55:00Z", lag_seconds: [420, 540] };

const BUCKET_MS = 5 * 60 * 1000;
const START_RATE = { EURUSD: 1.0842, GBPUSD: 1.2671, USDJPY: 148.215, AUDUSD: 0.6584, USDCAD: 1.3562 };

export const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
export const ms = (s) => Date.parse(s);

// Records are produced bucket by bucket. The random draws do not depend on `pin`, so a
// pinned and an unpinned responder see identical data except for the unit change.
export function generateFeed({ pin = "latest", seed = FEED_SEED, start = HISTORY_START, end = HISTORY_END } = {}) {
  const rng = makeRng(seed, "feed");
  const rate = { ...START_RATE };
  const out = [];
  const v23 = ms(V23_AT);
  const lateFrom = ms(LATE_EPISODE.from);
  const lateTo = ms(LATE_EPISODE.to);
  for (let t = ms(start); t < ms(end); t += BUCKET_MS) {
    for (const pair of PAIRS) {
      const step = rng.gauss() * (pair === "USDJPY" ? 0.02 : 0.00012);
      rate[pair] = Math.max(0.0001, rate[pair] + step);
      const dp = pair === "USDJPY" ? 3 : 5;
      const notionalK = Math.min(50000, Math.max(1000, Math.round(Math.exp(Math.log(8000) + 0.6 * rng.gauss()))));
      const tradeCount = rng.int(40, 400);
      const normalLag = rng.int(20, 40);
      const lateLag = rng.int(LATE_EPISODE.lag_seconds[0], LATE_EPISODE.lag_seconds[1]);
      const inLate = t >= lateFrom && t < lateTo;
      const changed = t >= v23 && pin !== "2.2";
      out.push({
        pair,
        bucket_start: iso(t),
        rate: rate[pair].toFixed(dp),
        notional: changed ? notionalK * 1000 : notionalK,
        trade_count: tradeCount,
        published_at: iso(t + (inLate ? lateLag : normalLag) * 1000),
        schema_version: changed ? "2.3.0" : "2.2.0",
      });
    }
  }
  return out;
}
