// Wire formats shared by responders and tallies (CONTRACT.md sections 1, 3.3 and 3.5).
//
// cc-share-json/0 is the in-memory @divviup/prio3 0.8.0 input-share object written as
// JSON: bigint -> decimal string, bytes -> {"$b64u": "..."}. The library has no decode,
// so the tally rebuilds the object from JSON and then re-derives every field element
// from the wire bytes (see vdaf.mjs) instead of trusting the JSON numbers.
import { createHash } from "node:crypto";

export const SHARE_FORMAT = "cc-share-json/0";
export const QUERY_KEYS = ["schema", "query_id", "feed_id", "field", "deviation", "since",
  "baseline_hours", "issued_at", "asker"];
export const INPUT_SHARE_KEYS = ["measurementShare", "proofsShare", "wireMeasurementShare",
  "wireProofShare", "blind"];
export const REPORT_KEYS = ["schema", "query_id", "query_hash", "responder_id", "report_id",
  "nonce", "public_share", "input_share", "commitment", "sent_at"];
export const ACK_KEYS = ["ok", "tally", "query_id", "responder_id", "report_id", "received_at"];
export const RESULT_KEYS = ["ok", "status", "submitted", "rejected", "agg_share", "agg_param",
  "query_hash", "tally"];

export class CodecError extends Error {
  constructor(message) { super(message); this.code = "MALFORMED_SHARE"; }
}

export const b64u = {
  encode: (bytes) => Buffer.from(bytes).toString("base64url"),
  decode(text) {
    if (typeof text !== "string" || !/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1) {
      throw new CodecError("not base64url without padding");
    }
    const out = Buffer.from(text, "base64url");
    if (out.toString("base64url") !== text) throw new CodecError("non-canonical base64url");
    return out;
  },
};

export const sha256hex = (bytes) => createHash("sha256").update(bytes).digest("hex");

// Keys in the listed order, no whitespace. Missing keys are an error, extra keys dropped
// by the caller's choice of list (verifiers check for extras separately).
export function ordered(obj, keys) {
  const out = {};
  for (const k of keys) {
    if (!(k in obj)) throw new CodecError(`missing ${k}`);
    out[k] = obj[k];
  }
  return out;
}

export const canonicalQueryBytes = (query) => Buffer.from(JSON.stringify(ordered(query, QUERY_KEYS)));
export const queryHash = (query) => sha256hex(canonicalQueryBytes(query));

export function encodeInputShare(share) {
  const out = {};
  for (const k of INPUT_SHARE_KEYS) {
    const v = share[k];
    if (Array.isArray(v)) out[k] = v.map((x) => {
      if (typeof x !== "bigint") throw new CodecError(`${k} holds a non-bigint`);
      return x.toString(10);
    });
    else if (v instanceof Uint8Array) out[k] = { $b64u: b64u.encode(v) };
    else throw new CodecError(`input share field ${k} missing or of wrong type`);
  }
  return out;
}

const DEC = /^(0|[1-9][0-9]{0,19})$/;
export function decodeInputShare(json) {
  if (!json || typeof json !== "object" || Array.isArray(json)) throw new CodecError("input_share is not an object");
  const extra = Object.keys(json).filter((k) => !INPUT_SHARE_KEYS.includes(k));
  if (extra.length) throw new CodecError(`unknown input_share field ${extra[0]}`);
  const out = {};
  for (const k of ["measurementShare", "proofsShare"]) {
    const v = json[k];
    if (!Array.isArray(v) || v.length > 64) throw new CodecError(`${k} is not a short array`);
    out[k] = v.map((x) => {
      if (typeof x !== "string" || !DEC.test(x)) throw new CodecError(`${k} holds a non-decimal`);
      return BigInt(x);
    });
  }
  for (const k of ["wireMeasurementShare", "wireProofShare", "blind"]) {
    const v = json[k];
    if (!v || typeof v !== "object" || Object.keys(v).length !== 1 || typeof v.$b64u !== "string" || v.$b64u.length > 4096) {
      throw new CodecError(`${k} is not {"$b64u": "..."}`);
    }
    out[k] = b64u.decode(v.$b64u);
  }
  return out;
}

// Canonical bytes a responder signs and a tally verifies (report without sig).
export function canonicalReportBytes(report) {
  const o = ordered(report, REPORT_KEYS);
  o.input_share = ordered(o.input_share, INPUT_SHARE_KEYS);
  return Buffer.from(JSON.stringify(o));
}
export const canonicalAckBytes = (ack) => Buffer.from(JSON.stringify(ordered(ack, ACK_KEYS)));
export const canonicalResultBytes = (res) => Buffer.from(JSON.stringify(ordered(res, RESULT_KEYS)));

// Field64 little-endian 8 bytes <-> hex16, as used for agg_share.
export const FIELD64_P = 18446744069414584321n;
export function field64ToHex(x) {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(x));
  return b.toString("hex");
}
export function hexToField64(hex) {
  if (typeof hex !== "string" || !/^[0-9a-f]{16}$/.test(hex)) throw new CodecError("agg_share is not 16 hex chars");
  const v = Buffer.from(hex, "hex").readBigUInt64LE();
  if (v >= FIELD64_P) throw new CodecError("agg_share is not a Field64 element");
  return v;
}

export function utcSeconds(ms) {
  return new Date(Math.floor(ms / 1000) * 1000).toISOString().replace(".000Z", "Z");
}
