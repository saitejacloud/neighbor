// Deterministic deviation detectors a responder's monitors run over its ingested feed.
// Each takes the records inside the current window and the baseline records and says
// whether it fired. No model is involved anywhere here.
import { ms } from "./feed.mjs";

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const n = s.length;
  return n === 0 ? NaN : n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
};
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const std = (xs) => {
  const m = mean(xs);
  return Math.sqrt(mean(xs.map((x) => (x - m) ** 2)));
};
const decimals = (s) => (String(s).split(".")[1] || "").length;
const lagSeconds = (r) => (ms(r.published_at) - ms(r.bucket_start)) / 1000;

const MIN_BASELINE = 50;

// returns { fired: boolean, observed?: number } or null when there is not enough data
export const detectors = {
  // values moved by a constant factor: window median / baseline median far from 1
  unit_shift(field, win, base) {
    const w = win.map((r) => r[field]).filter((v) => typeof v === "number");
    const b = base.map((r) => r[field]).filter((v) => typeof v === "number");
    if (!w.length || b.length < MIN_BASELINE) return null;
    const ratio = median(w) / median(b);
    return { fired: ratio > 100 || ratio < 0.01, observed: Math.round(ratio * 10) / 10 };
  },
  // share of nulls above baseline share + 20 points
  null_rate(field, win, base) {
    if (!win.length || base.length < MIN_BASELINE) return null;
    const share = (rs) => rs.filter((r) => r[field] == null).length / rs.length;
    const w = share(win);
    return { fired: w > share(base) + 0.2, observed: Math.round(w * 1000) / 1000 };
  },
  // fewer decimals than the baseline typically has
  precision_loss(field, win, base) {
    if (!win.length || base.length < MIN_BASELINE) return null;
    const w = median(win.map((r) => decimals(r[field])));
    const b = median(base.map((r) => decimals(r[field])));
    return { fired: w < b - 1, observed: w };
  },
  // mean of log-values outside baseline band (4 sigma of the window mean)
  distribution_shift(field, win, base) {
    const w = win.map((r) => r[field]).filter((v) => typeof v === "number" && v > 0).map(Math.log);
    const b = base.map((r) => r[field]).filter((v) => typeof v === "number" && v > 0).map(Math.log);
    if (!w.length || b.length < MIN_BASELINE) return null;
    const z = (mean(w) - mean(b)) / (std(b) / Math.sqrt(w.length));
    return { fired: Math.abs(z) > 4, observed: Math.round(z * 10) / 10 };
  },
  // publication lag well beyond the baseline's typical lag (field must be published_at)
  staleness(_field, win, base) {
    if (!win.length || base.length < MIN_BASELINE) return null;
    const w = median(win.map(lagSeconds));
    const b = median(base.map(lagSeconds));
    return { fired: w > b + 180, observed: Math.round(w) };
  },
};
