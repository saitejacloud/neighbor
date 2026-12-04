// neighbor-share-json/0: wire form of a @divviup/prio3 0.8 input share. The library can encode
// an input share but has no decode, so shares cross the network as the in-memory object
// serialised with bigint -> decimal string and Buffer/Uint8Array -> {"$b64u": "..."}.
// decodeShareJson rebuilds the object a tally passes to Prio3.prepareInit.
import { Buffer } from "node:buffer";

export function encodeShareJson(value) {
  if (typeof value === "bigint") return value.toString(10);
  if (value instanceof Uint8Array) return { $b64u: Buffer.from(value).toString("base64url") };
  if (Array.isArray(value)) return value.map(encodeShareJson);
  if (value && typeof value === "object") {
    const o = {};
    for (const k of Object.keys(value).sort()) o[k] = encodeShareJson(value[k]);
    return o;
  }
  throw new TypeError(`neighbor-share-json/0 cannot encode ${typeof value}`);
}

// Strings in a share are always bigints (decimal); anything else is a malformed share.
export function decodeShareJson(json) {
  if (typeof json === "string") {
    if (!/^[0-9]+$/.test(json)) throw new TypeError("neighbor-share-json/0: bad decimal string");
    return BigInt(json);
  }
  if (Array.isArray(json)) return json.map(decodeShareJson);
  if (json && typeof json === "object") {
    const keys = Object.keys(json);
    if (keys.length === 1 && keys[0] === "$b64u") {
      if (typeof json.$b64u !== "string") throw new TypeError("neighbor-share-json/0: bad $b64u");
      return Buffer.from(json.$b64u, "base64url");
    }
    const o = {};
    for (const k of keys) o[k] = decodeShareJson(json[k]);
    return o;
  }
  throw new TypeError("neighbor-share-json/0: unsupported value");
}
