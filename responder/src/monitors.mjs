// Runs a responder's monitors over its ingested (synthetic) feed and records the alerts.
// Output has the shape in CONTRACT.md section 6 ("Monitor file shape").
import { FEED_ID, PAIRS, generateFeed, iso, ms } from "./feed.mjs";
import { detectors } from "./detectors.mjs";

const BUCKET = 5 * 60 * 1000;
export const CHECKS_FROM = "2026-12-12T00:00:00Z";
export const CHECKS_TO = "2026-12-15T09:00:00Z"; // inclusive

const RULE_TEXT = {
  unit_shift: (f) => `median ratio of ${f} > 100 (or < 0.01) vs baseline`,
  null_rate: (f) => `share of null ${f} > baseline share + 0.2`,
  precision_loss: (f) => `median decimals of ${f} more than 1 below baseline`,
  distribution_shift: (f) => `mean log ${f} more than 4 sigma from baseline`,
  staleness: () => "median publish lag > baseline lag + 180 s",
};

export function runMonitors(responderId, profile, { feed } = {}) {
  const records = feed || generateFeed({ pin: profile.endpoint_pin });
  const t0 = ms(records[0].bucket_start);
  const byBucket = [];
  for (let i = 0; i < records.length; i += PAIRS.length) byBucket.push(records.slice(i, i + PAIRS.length));
  const slice = (fromMs, toMsExcl) => {
    const lo = Math.max(0, Math.ceil((fromMs - t0) / BUCKET));
    const hi = Math.min(byBucket.length, Math.ceil((toMsExcl - t0) / BUCKET));
    return byBucket.slice(lo, hi).flat();
  };
  const monitors = profile.monitors.map((m) => {
    const detect = detectors[m.deviation];
    const alerts = [];
    let firing = false;
    const step = m.check_every_min * 60 * 1000;
    const offset = m.check_offset_min * 60 * 1000;
    for (let t = ms(CHECKS_FROM) + offset; t <= ms(CHECKS_TO); t += step) {
      // a check at t sees buckets that started at or before t - 5 min (published ~30 s after start)
      const lastBucket = t - BUCKET;
      const winStart = lastBucket - (m.window_buckets - 1) * BUCKET;
      const win = slice(winStart, lastBucket + BUCKET);
      const base = slice(t - m.baseline_hours * 3600 * 1000, winStart);
      const r = detect(m.field, win, base);
      if (!r) continue;
      if (r.fired && !firing) {
        alerts.push(m.deviation === "unit_shift"
          ? { fired_at: iso(t), observed_ratio: r.observed }
          : { fired_at: iso(t), observed: r.observed });
      }
      firing = r.fired;
    }
    return {
      monitor_id: m.monitor_id, feed_id: FEED_ID, field: m.field, deviation: m.deviation,
      baseline_hours: m.baseline_hours, rule: RULE_TEXT[m.deviation](m.field), alerts,
    };
  });
  return { responder_id: responderId, monitors };
}
