// The vendor's three tools, independent of HTTP and of the runtime (Node or Workers).
// Contract section 2.3. No node:fs here: the cohort, the query validator and the storage
// backend are passed in (see node.mjs for the Node wiring, hosting/workers/vendor.mjs for Workers).
import { stableStringify, canonicalQuery, queryHash, parseUtc, toUtc, sha256Hex } from "./canonical.mjs";
import { ENTRIES } from "./changelog.mjs";
import { FEED_ID } from "./feed.mjs";
import { verifyEvidence } from "./evidence.mjs";
import { IncidentStore } from "./store.mjs";
import { ephemeralSigner } from "./keys.mjs";

const UUID4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const MAX_SPAN_MS = 7 * 24 * 3600 * 1000;

export const ok = (o) => ({ ok: true, ...o });
export const refuse = (code, reason, extra = {}) => ({ ok: false, reason, code, ...extra });

/** The vendor's view of a parsed cohort.json. */
export function cohortView(c) {
  return { raw: c, feedId: c.feed_id, nMin: c.n_min, k: c.k, tallies: c.tallies, responders: c.responders, askerOrigin: c.asker.origin, vendor: c.vendor };
}

export class Vendor {
  /**
   * @param {object} o
   * @param {object} o.cohort           from cohortView() / node.mjs loadCohort()
   * @param {(query:object)=>boolean} o.validateQuery  the query JSON Schema validator (Ajv at run time in Node, precompiled in Workers)
   * @param {()=>number} [o.now]        clock, ms
   * @param {(tallyId:string)=>Promise<string>} o.getTallyKey
   * @param {object} [o.storage]        a storage backend (kit/server/storage.mjs); memory when omitted
   * @param {object} [o.fault]          a FaultMode (test mode only)
   * @param {object} [o.signer]         from keys.mjs; signs the filing result
   */
  constructor({ cohort, validateQuery, now = Date.now, getTallyKey, storage, fault = null, signer = ephemeralSigner() }) {
    if (typeof validateQuery !== "function") throw new Error("Vendor needs validateQuery");
    this.signer = signer;
    this.cohort = cohort;
    this.now = now;
    this.getTallyKey = getTallyKey;
    this.store = new IncidentStore(storage);
    this.fault = fault;
    this.validateQuery = validateQuery;
  }

  checkedAt() { return toUtc(this.now()); }

  status({ feed_id } = {}) {
    if (feed_id !== FEED_ID) return refuse("UNKNOWN_FEED", `Unknown feed. This vendor publishes ${FEED_ID}.`);
    return ok({ feed_id: FEED_ID, status: "operational", checked_at: this.checkedAt() });
  }

  changelog({ feed_id, since, until } = {}) {
    if (feed_id !== FEED_ID) return refuse("UNKNOWN_FEED", `Unknown feed. This vendor publishes ${FEED_ID}.`);
    const s = parseUtc(since);
    if (s == null) return refuse("BAD_RANGE", "since must be a UTC time like 2026-12-14T00:00:00Z.");
    let u;
    if (until === undefined || until === null) u = s + MAX_SPAN_MS;
    else { u = parseUtc(until); if (u == null) return refuse("BAD_RANGE", "until must be a UTC time like 2026-12-15T12:00:00Z."); }
    if (u < s) return refuse("BAD_RANGE", "until is before since.");
    if (u - s > MAX_SPAN_MS) return refuse("SPAN_TOO_LONG", "The range may span at most 7 days.");
    const entries = ENTRIES
      .filter((e) => { const t = Date.parse(e.released_at); return t >= s && t <= u; })
      .sort((a, b) => b.released_at.localeCompare(a.released_at))
      .map((e) => structuredClone(e));
    return ok({ feed_id: FEED_ID, entries });
  }

  /** Parts that identify one filing, used for idempotent replay (the key is excluded). */
  static argsHash(args) {
    const { idempotency_key, ...rest } = args;
    return sha256Hex(stableStringify(rest));
  }

  incidentResult(incident, replayed) {
    return this.signer.signObject(ok({ incident_id: incident.incident_id, affected_count: incident.affected_count, cohort_size: incident.cohort_size, status: incident.status, replayed }));
  }

  /**
   * file_joint_incident. `ctx.browserOrigin` is the HTTP Origin header when a browser called.
   * Returns {result, after} where `after` is the fault to apply once the outcome is decided.
   */
  async fileJointIncident(args, ctx = {}) {
    const decided = (result, fault = null) => ({ result, fault });
    if (!args || typeof args !== "object" || Array.isArray(args)) return decided(refuse("BAD_ARGS", "Arguments must be an object."));
    if (ctx.browserOrigin && ctx.browserOrigin !== this.cohort.askerOrigin && !(ctx.extraOrigins || []).includes(ctx.browserOrigin)) {
      return decided(refuse("ORIGIN_NOT_ALLOWED", "Only the asking site may file an incident."));
    }
    const key = args.idempotency_key;
    if (typeof key !== "string" || !UUID4.test(key)) return decided(refuse("BAD_ARGS", "idempotency_key must be a lowercase UUID v4 made when the draft was opened."));
    const argsHash = Vendor.argsHash(args);

    // 1. Replay or conflict first, so a retry works even if a tally is down.
    const seen = this.store.byKeyEntry(key);
    if (seen) return decided(seen.argsHash === argsHash
      ? this.incidentResult(seen.incident, true)
      : refuse("IDEMPOTENCY_CONFLICT", "This idempotency key was already used with different arguments. Nothing was filed.", { incident_id: seen.incident_id }),
    this.fault?.take());

    // 2. Validate. Refusals store nothing and leave the key unused.
    const { query, evidence, likely_cause_version, contact_origin } = args;
    if (!query || typeof query !== "object" || !this.validateQuery(query)) return decided(refuse("BAD_QUERY", "query does not match the Common Cause query schema."));
    if (query.feed_id !== FEED_ID) return decided(refuse("UNKNOWN_FEED", `Unknown feed. This vendor publishes ${FEED_ID}.`));
    if (typeof contact_origin !== "string" || contact_origin !== query.asker) return decided(refuse("BAD_ARGS", "contact_origin must equal query.asker."));
    if (typeof likely_cause_version !== "string" || !ENTRIES.some((e) => e.version === likely_cause_version)) return decided(refuse("UNKNOWN_VERSION", "likely_cause_version is not in the changelog."));
    const v = await verifyEvidence({ query, evidence }, { tallies: this.cohort.tallies, nMin: this.cohort.nMin }, this.getTallyKey);
    if (!v.ok) return decided(v);
    if (v.count < this.cohort.k) return decided(refuse("BELOW_THRESHOLD", `The count is below the threshold of ${this.cohort.k}. Nothing was filed.`));

    // 3. Check and insert with no await in between (concurrent same-key requests).
    const again = this.store.byKeyEntry(key);
    if (again) return decided(again.argsHash === argsHash ? this.incidentResult(again.incident, true) : refuse("IDEMPOTENCY_CONFLICT", "This idempotency key was already used with different arguments. Nothing was filed.", { incident_id: again.incident_id }), this.fault?.take());
    const dup = this.store.byQueryId(query.query_id);
    if (dup) return decided(refuse("ALREADY_FILED", "An incident for this query already exists under another key.", { incident_id: dup.incident_id }));
    const fault = this.fault?.take() ?? null;
    if (fault?.kind === "fail_before") return decided(null, fault); // dropped before anything is stored
    const incident = this.store.add({
      incident_id: this.store.nextId(),
      status: "open",
      feed_id: query.feed_id,
      field: query.field,
      deviation: query.deviation,
      since: query.since,
      baseline_hours: query.baseline_hours,
      affected_count: v.count,
      submitted: v.submitted,
      cohort_size: this.cohort.responders.length,
      likely_cause_version,
      contact_origin,
      query_id: query.query_id,
      query_hash: queryHash(query),
      key_fingerprint: sha256Hex(key).slice(0, 12),
      filed_at: this.checkedAt(),
      recorded_wall_at: toUtc(Date.now()),
    }, key, argsHash);
    return decided(this.incidentResult(incident, false), fault);
  }

  /** Public view of incidents: counts only, never who said yes. */
  publicIncidents({ query_id } = {}) {
    const list = query_id ? this.store.incidents.filter((i) => i.query_id === query_id) : this.store.incidents;
    return list.map((i) => ({ ...i }));
  }
}

export { canonicalQuery };
