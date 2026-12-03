// Query building and validation for the Common Cause asker.
// The query is built in code from the enumerations in kit/contract/query.schema.json.
// No free text is ever placed in a query. validateQuery() mirrors the schema so the
// browser can check outbound bytes without a JSON Schema library; a test proves it
// agrees with ajv on the contract examples and on generated cases.

export const QUERY_SCHEMA_ID = "common-cause-query/0.1";
export const FEEDS = ["quillon.fx_spot.5m"];
export const FIELDS = ["rate", "notional", "trade_count", "published_at"];
export const DEVIATIONS = ["unit_shift", "null_rate", "precision_loss", "distribution_shift", "staleness"];
export const BASELINES = [24, 72, 168];
export const KEY_ORDER = ["schema", "query_id", "feed_id", "field", "deviation", "since", "baseline_hours", "issued_at", "asker"];

const UUID4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SINCE = /^20[0-9]{2}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][05]:00Z$/;
const ISSUED = /^20[0-9]{2}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]Z$/;
const ASKER = /^https?:\/\/[a-z0-9.-]+(:[0-9]{2,5})?$/;

/** UTC time as YYYY-MM-DDTHH:MM:SSZ (whole seconds). */
export function utcSeconds(date) {
  return new Date(Math.floor(date.getTime() / 1000) * 1000).toISOString().replace(".000Z", "Z");
}

/** Round a time down to its 5-minute boundary, seconds 00. */
export function floor5(date) {
  const ms = 5 * 60 * 1000;
  return new Date(Math.floor(date.getTime() / ms) * ms);
}

/** Returns a list of plain-sentence problems; empty means valid. */
export function validateQuery(q) {
  const errs = [];
  if (q === null || typeof q !== "object" || Array.isArray(q)) return ["query is not an object"];
  for (const k of Object.keys(q)) if (!KEY_ORDER.includes(k)) errs.push(`unknown field "${k}"`);
  for (const k of KEY_ORDER) if (!(k in q)) errs.push(`missing field "${k}"`);
  if ("schema" in q && q.schema !== QUERY_SCHEMA_ID) errs.push("schema must be " + QUERY_SCHEMA_ID);
  if ("query_id" in q && !(typeof q.query_id === "string" && UUID4.test(q.query_id))) errs.push("query_id must be a lowercase UUID v4");
  if ("feed_id" in q && !FEEDS.includes(q.feed_id)) errs.push("feed_id is not a known feed");
  if ("field" in q && !FIELDS.includes(q.field)) errs.push("field is not in the enum");
  if ("deviation" in q && !DEVIATIONS.includes(q.deviation)) errs.push("deviation is not in the enum");
  if ("since" in q && !(typeof q.since === "string" && SINCE.test(q.since))) errs.push("since must be UTC on a 5-minute boundary");
  if ("baseline_hours" in q && !BASELINES.includes(q.baseline_hours)) errs.push("baseline_hours must be 24, 72 or 168");
  if ("issued_at" in q && !(typeof q.issued_at === "string" && ISSUED.test(q.issued_at))) errs.push("issued_at must be UTC whole seconds");
  if ("asker" in q && !(typeof q.asker === "string" && q.asker.length <= 100 && ASKER.test(q.asker))) errs.push("asker must be a bare origin");
  if (errs.length === 0 && Date.parse(q.since) > Date.parse(q.issued_at)) errs.push("since is after issued_at");
  return errs;
}

/**
 * Build a query from enum choices. Throws if any choice is not an enum value.
 * @param {{feed_id?:string, field:string, deviation:string, since:Date|string, baseline_hours:number}} choice
 * @param {{now:Date, asker:string, uuid?:()=>string}} ctx
 */
export function buildQuery(choice, ctx) {
  const since = floor5(choice.since instanceof Date ? choice.since : new Date(choice.since));
  const q = {
    schema: QUERY_SCHEMA_ID,
    query_id: (ctx.uuid || (() => globalThis.crypto.randomUUID()))(),
    feed_id: choice.feed_id || FEEDS[0],
    field: choice.field,
    deviation: choice.deviation,
    since: utcSeconds(since),
    baseline_hours: Number(choice.baseline_hours),
    issued_at: utcSeconds(ctx.now),
    asker: ctx.asker,
  };
  const errs = validateQuery(q);
  if (errs.length) throw new Error("query not valid: " + errs.join("; "));
  return q;
}

/** Canonical bytes: keys in contract order, no whitespace. */
export function canonicalQuery(q) {
  const o = {};
  for (const k of KEY_ORDER) o[k] = q[k];
  return JSON.stringify(o);
}

export async function sha256Hex(text) {
  const data = typeof text === "string" ? new TextEncoder().encode(text) : text;
  const buf = await globalThis.crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function queryHash(q) {
  return sha256Hex(canonicalQuery(q));
}
