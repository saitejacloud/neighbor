// One responder's configuration from a cohort object (no file system): shared by the Node
// loader (config.mjs, which adds file paths) and the Worker (hosted cohort).
export function responderConfig(cohort, id, { port, now } = {}) {
  const entry = cohort.responders.find((r) => r.id === id);
  if (!entry) throw new Error(`unknown responder id ${JSON.stringify(id)}; cohort has ${cohort.responders.map((r) => r.id).join(", ")}`);
  return {
    id,
    displayName: entry.name,
    origin: entry.origin,
    port: port ?? entry.port,
    feedId: cohort.feed_id,
    asker: cohort.asker,
    tallies: cohort.tallies.map((t) => ({ id: t.id, origin: t.origin, port: t.port })),
    now: now ?? (() => new Date()),
  };
}
