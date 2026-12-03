// Canonical forms used by the vendor. Fresh code, Apache-2.0.
import { createHash } from "node:crypto";

export const QUERY_KEY_ORDER = ["schema", "query_id", "feed_id", "field", "deviation", "since", "baseline_hours", "issued_at", "asker"];

/** Canonical query bytes (contract section 1): fixed key order, no whitespace. */
export function canonicalQuery(query) {
  const ordered = {};
  for (const k of QUERY_KEY_ORDER) ordered[k] = query[k];
  return JSON.stringify(ordered);
}

export function sha256Hex(text) {
  return createHash("sha256").update(text).digest("hex");
}

export function queryHash(query) {
  return sha256Hex(canonicalQuery(query));
}

/** JSON with object keys sorted at every depth: equal data gives equal text. */
export function stableStringify(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(",")}}`;
}

export function toUtc(date) {
  return new Date(date).toISOString().replace(/\.\d{3}Z$/, "Z");
}

export const UTC_SECONDS = /^20[0-9]{2}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]Z$/;

export function parseUtc(text) {
  if (typeof text !== "string" || !UTC_SECONDS.test(text)) return null;
  const ms = Date.parse(text);
  return Number.isNaN(ms) || toUtc(ms) !== text ? null : ms;
}
