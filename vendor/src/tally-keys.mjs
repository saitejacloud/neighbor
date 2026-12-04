// Reads a tally's public key from its well-known file, server-to-server (contract 3.5).
// Runtime-neutral: in Node it fetches http://127.0.0.1:<port> (or a given base URL); in
// Workers `fetchFor(tallyId)` returns the service binding's fetch.

/**
 * :param cohort: cohortView()
 * :param baseUrls: { [tallyId]: base URL } overrides (tests)
 * :param fetchFor: (tallyId) => fetch-like function, default the global fetch
 */
export function tallyKeyFetcher(cohort, { baseUrls = {}, fetchFor = () => fetch } = {}) {
  return async (tallyId) => {
    const t = cohort.tallies.find((x) => x.id === tallyId);
    if (!t) throw new Error("unknown tally");
    const base = baseUrls[tallyId] || (t.port ? `http://127.0.0.1:${t.port}` : t.origin);
    const resp = await fetchFor(tallyId)(`${base}/.well-known/common-cause.json`, { signal: AbortSignal.timeout(3000) });
    if (!resp.ok) throw new Error(`well-known ${resp.status}`);
    const j = await resp.json();
    if (j.id !== tallyId || typeof j.signing_key !== "string") throw new Error("bad well-known file");
    return j.signing_key;
  };
}
