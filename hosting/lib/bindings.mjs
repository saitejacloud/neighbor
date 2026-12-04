// Which Worker calls which, server to server, over service bindings (no public URL hop).
// Pure data + helpers, safe to import inside a Worker.

/** Binding name on `env` for a peer origin id, e.g. tally-a -> TALLY_A. */
export const bindingName = (id) => id.toUpperCase().replace(/-/g, "_");

/** Server-to-server peers of each origin. Only the leader calls the helper, so no cycle. */
export function peersOf(id) {
  if (/^r[1-7]$/.test(id)) return ["tally-a", "tally-b"]; // responders submit shares to both tallies
  if (id === "tally-a") return ["tally-b"];                // leader -> helper prep exchange
  if (id === "vendor") return ["tally-a", "tally-b"];      // reads both tallies' public keys
  return [];                                               // tally-b, asker (browser does the rest)
}

/**
 * Named entrypoint a binding targets, or undefined for the peer's default (public) fetch.
 * The leader reaches the helper's prep exchange through the helper's TallyLink entrypoint,
 * which is not reachable from the public workers.dev URL.
 */
export function peerEntrypoint(from, to) {
  return from === "tally-a" && to === "tally-b" ? "TallyLink" : undefined;
}

/** First deploy order: every Worker after the Workers it binds to. */
export const DEPLOY_ORDER = ["tally-b", "tally-a", "vendor", "r1", "r2", "r3", "r4", "r5", "r6", "r7", "asker"];

/**
 * In a Worker: (peerId) => fetch function that goes through that peer's service binding.
 * The URL host is ignored by the binding; the path and the request are passed on.
 */
export function peerFetcher(env) {
  return (peerId) => {
    const b = env[bindingName(peerId)];
    if (!b || typeof b.fetch !== "function") throw new Error(`no service binding ${bindingName(peerId)} for ${peerId}`);
    return (url, init) => b.fetch(url, init);
  };
}
