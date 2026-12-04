// Prio3Count (draft-irtf-cfrg-vdaf-08, @divviup/prio3 0.8.0) with 2 shares, and the
// pieces the library lacks: decoding of input shares, prep shares and prep messages.
import { randomBytes } from "node:crypto";
import { Prio3Count } from "@divviup/prio3";
import { CodecError, b64u, decodeInputShare, encodeInputShare } from "./codec.mjs";

export const vdaf = new Prio3Count({ shares: 2 });
const { flp, proofs } = vdaf;
const field = flp.field;
const SEED = vdaf.xof.seedSize; // 16
// Usage tags from prio3.js (private enum in the library): 1 MeasurementShare, 2 ProofShare.
const USAGE_MEASUREMENT_SHARE = 1;
const USAGE_PROOF_SHARE = 2;

if (flp.jointRandLen !== 0 || vdaf.shares !== 2 || proofs !== 1) {
  throw new Error("tally/vdaf.mjs assumes Prio3Count, 2 shares, 1 proof, no joint randomness");
}

const sameVec = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

// Responder side: shard one bit. Returns the two neighbor-share-json/0 objects, the shared
// nonce and the encodeInputShare bytes (for the disclosure ledger hash).
export async function shardBit(bit, { nonce = randomBytes(vdaf.nonceSize), rand = randomBytes(vdaf.randSize) } = {}) {
  if (bit !== 0 && bit !== 1) throw new Error("bit must be 0 or 1");
  const { publicShare, inputShares } = await vdaf.shard(bit === 1, nonce, rand);
  if (publicShare.jointRandParts.length !== 0) throw new Error("unexpected public share");
  return {
    nonce: b64u.encode(nonce),
    public_share: "",
    input_shares: inputShares.map(encodeInputShare),
    encoded: inputShares.map((s) => vdaf.encodeInputShare(s)),
  };
}

// Tally side: rebuild the in-memory share for aggregatorId from neighbor-share-json/0. Every
// field element is re-derived from the wire bytes (the only part encodeInputShare
// covers); the JSON numbers must agree, else the share is refused.
export async function rebuildInputShare(json, aggregatorId) {
  const s = decodeInputShare(json);
  if (s.blind.length !== 0) throw new CodecError("blind must be empty for Prio3Count");
  let measurementShare, proofsShare;
  if (aggregatorId === 0) {
    if (s.wireMeasurementShare.length !== flp.measurementLen * field.encodedSize
      || s.wireProofShare.length !== flp.proofLen * proofs * field.encodedSize) {
      throw new CodecError("leader share has the wrong length");
    }
    try {
      measurementShare = field.decode(s.wireMeasurementShare);
      proofsShare = field.decode(s.wireProofShare);
    } catch { throw new CodecError("leader share is not Field64"); }
    if (measurementShare.some((x) => x >= field.modulus) || proofsShare.some((x) => x >= field.modulus)) {
      throw new CodecError("leader share element out of range");
    }
  } else if (aggregatorId === 1) {
    if (s.wireMeasurementShare.length !== SEED || s.wireProofShare.length !== SEED) {
      throw new CodecError("helper share seeds have the wrong length");
    }
    measurementShare = await vdaf.pseudorandom(flp.measurementLen, USAGE_MEASUREMENT_SHARE, s.wireMeasurementShare, Buffer.of(1));
    proofsShare = await vdaf.pseudorandom(flp.proofLen * proofs, USAGE_PROOF_SHARE, s.wireProofShare, Buffer.from([proofs, 1]));
  } else {
    throw new Error("aggregatorId must be 0 or 1");
  }
  if (!sameVec(measurementShare, s.measurementShare) || !sameVec(proofsShare, s.proofsShare)) {
    throw new CodecError("JSON field elements do not match the wire bytes");
  }
  return { ...s, measurementShare, proofsShare };
}

export function decodeNonce(text) {
  const n = b64u.decode(text);
  if (n.length !== vdaf.nonceSize) throw new CodecError("nonce must be 16 bytes");
  return n;
}

export async function prepInit(verifyKey, aggregatorId, nonce, inputShare) {
  return vdaf.prepareInit(verifyKey, aggregatorId, null, nonce, { jointRandParts: [] }, inputShare);
}

// Prep share wire form: b64url of encodePreparationShare (verifier share, Field64 LE).
export const encodePrepShare = (ps) => b64u.encode(vdaf.encodePreparationShare(ps));
export function decodePrepShare(text) {
  const bytes = b64u.decode(text);
  if (bytes.length !== flp.verifierLen * proofs * field.encodedSize) throw new CodecError("prep share has the wrong length");
  const verifiersShare = field.decode(bytes);
  if (verifiersShare.some((x) => x >= field.modulus)) throw new CodecError("prep share element out of range");
  return { verifiersShare, jointRandomnessPart: Buffer.alloc(0) };
}

// Returns the prep message (b64url, "" for Prio3Count) or null if the proof fails.
export async function prepCombine(prepShares) {
  try {
    const msg = await vdaf.unshardPreparationShares(null, prepShares);
    return b64u.encode(vdaf.encodePreparationMessage(msg));
  } catch { return null; }
}

export function prepFinish(state, prepMessageText) {
  const jointRand = b64u.decode(prepMessageText);
  const out = vdaf.prepareNext(state, { jointRand });
  if (!out.outputShare) throw new Error("Prio3Count has one round");
  return out.outputShare;
}

export const aggregate = (outputShares) => vdaf.aggregate(null, outputShares)[0];
