// The deterministic answer rule from CONTRACT.md section 1. No LLM, no I/O.
//   bit = 1 iff the responder has a monitor with the same (feed_id, field, deviation,
//   baseline_hours) whose alert fired at t with since <= t <= issued_at.
// "We do not monitor that field" gives 0, same as "no deviation", by design.
// Times are fixed-format UTC strings, so string comparison is time comparison.
export function evaluateQuery(monitorsDoc, query) {
  for (const m of monitorsDoc.monitors) {
    if (m.feed_id !== query.feed_id || m.field !== query.field || m.deviation !== query.deviation
      || m.baseline_hours !== query.baseline_hours) continue;
    for (const a of m.alerts) {
      if (a.fired_at >= query.since && a.fired_at <= query.issued_at) return 1;
    }
  }
  return 0;
}
