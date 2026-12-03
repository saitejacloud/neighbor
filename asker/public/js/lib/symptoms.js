// Symptom -> enum proposal. The output is only ever a proposal of enum values; the
// query itself is built and validated by buildQuery(). Text typed by the visitor never
// leaves the browser in no-key mode, and never goes into a query in any mode.
import { FIELDS, DEVIATIONS, BASELINES } from "./query.js";

// Preset symptoms for the picker (no-key mode).
export const PRESETS = [
  { id: "notional-x1000", label: "Trade notionals look about 1000x too big", field: "notional", deviation: "unit_shift", baseline_hours: 72 },
  { id: "rate-decimals", label: "FX rates lost decimal places", field: "rate", deviation: "precision_loss", baseline_hours: 72 },
  { id: "late-data", label: "Feed records arrive late", field: "published_at", deviation: "staleness", baseline_hours: 168 },
  { id: "missing-counts", label: "Trade counts are missing", field: "trade_count", deviation: "null_rate", baseline_hours: 24 },
  { id: "rate-drift", label: "Rates drift outside their normal band", field: "rate", deviation: "distribution_shift", baseline_hours: 72 },
];

const FIELD_WORDS = [
  ["notional", ["notional", "volume", "amount", "size", "trade value", "exposure"]],
  ["rate", ["rate", "price", "fx", "quote", "spot"]],
  ["trade_count", ["count", "number of trades", "trades"]],
  ["published_at", ["late", "stale", "delay", "lag", "timestamp", "published"]],
];
const DEVIATION_WORDS = [
  ["unit_shift", ["1000", "x1000", "thousand", "too big", "too large", "too small", "unit", "magnitude", "factor"]],
  ["precision_loss", ["decimal", "precision", "rounded", "rounding"]],
  ["staleness", ["late", "stale", "delay", "lag", "behind"]],
  ["null_rate", ["missing", "null", "blank", "empty"]],
  ["distribution_shift", ["drift", "spread", "band", "mean", "outlier", "weird", "wrong"]],
];

/** Deterministic keyword matcher used in no-key mode. Returns {field, deviation, baseline_hours, matched}. */
export function proposeFromText(text) {
  const t = String(text || "").toLowerCase();
  const pick = (table) => {
    for (const [value, words] of table) if (words.some((w) => t.includes(w))) return value;
    return null;
  };
  const field = pick(FIELD_WORDS);
  const deviation = pick(DEVIATION_WORDS);
  return {
    field: field || "notional",
    deviation: deviation || "unit_shift",
    baseline_hours: 72,
    matched: { field: !!field, deviation: !!deviation },
  };
}

/** Accept a proposal (from the matcher or an LLM) only if every value is an enum member. */
export function checkProposal(p) {
  if (!p || typeof p !== "object") return null;
  if (!FIELDS.includes(p.field) || !DEVIATIONS.includes(p.deviation)) return null;
  const baseline_hours = BASELINES.includes(Number(p.baseline_hours)) ? Number(p.baseline_hours) : 72;
  return { field: p.field, deviation: p.deviation, baseline_hours };
}
