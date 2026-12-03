// The vendor's raw changelog. Synthetic, written for this demo. Served unmodified.
export const FEED_ID = "quillon.fx_spot.5m";

export const ENTRIES = [
  {
    version: "2.3.0",
    released_at: "2026-12-15T02:05:00Z",
    title: "Notional reporting harmonised",
    body_markdown: "Notional values are now reported in base currency units for consistency across products.",
    fields: ["notional"],
  },
  {
    version: "2.2.0",
    released_at: "2026-10-20T15:00:00Z",
    title: "Trade count added to every record",
    body_markdown: "Each record now carries `trade_count`, the number of trades in the bucket. Existing fields are unchanged.",
    fields: ["trade_count"],
  },
  {
    version: "2.1.2",
    released_at: "2026-09-08T13:45:00Z",
    title: "JPY pair rounding corrected",
    body_markdown: "`rate` for USDJPY is now rounded to 3 decimal places consistently. Other pairs keep 5 decimal places.",
    fields: ["rate"],
  },
  {
    version: "2.1.0",
    released_at: "2026-07-14T16:00:00Z",
    title: "AUDUSD and USDCAD added",
    body_markdown: "Two new pairs join the feed. Consumers that filter on `pair` need no change.",
    fields: [],
  },
  {
    version: "2.0.0",
    released_at: "2026-03-02T15:00:00Z",
    title: "Five-minute buckets",
    body_markdown: "The feed moves from 15-minute to 5-minute buckets. The old endpoint is retired on 2026-06-30.",
    fields: ["bucket_start"],
  },
];
