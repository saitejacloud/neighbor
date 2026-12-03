// Changelog correlation in code (contract 2.3): an entry is a "likely cause" if it was
// released at or before the first anomaly, no more than 60 minutes before it, and lists
// the queried field. body_markdown is vendor text: shown as data, never interpreted.

export const WINDOW_MIN = 60;

export function correlate(entries, { firstAnomalyAt, field }) {
  const t = Date.parse(firstAnomalyAt);
  return (entries || []).map((e) => {
    const r = Date.parse(e.released_at);
    const lead = (t - r) / 60000;
    const timeOk = Number.isFinite(lead) && lead >= 0 && lead <= WINDOW_MIN;
    const fieldOk = Array.isArray(e.fields) && e.fields.includes(field);
    return { entry: e, lead_minutes: Number.isFinite(lead) ? lead : null, likely_cause: timeOk && fieldOk };
  });
}
