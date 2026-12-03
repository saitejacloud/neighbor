// Commitment, Prio3Count sharding and the signed report envelopes (CONTRACT.md 3.2, 3.3, 4).
import { randomBytes } from "node:crypto";
import { Prio3Count } from "@divviup/prio3";
import { b64u, sha256, signObject } from "./canonical.mjs";
import { encodeShareJson } from "./share-json.mjs";

export const vdaf = new Prio3Count({ shares: 2 });

// commitment = sha256( query_hash(32) || bit_byte || salt(32) ), hex
export function makeCommitment(queryHashBytes, bit, salt) {
  return sha256(queryHashBytes, Buffer.from([bit ? 1 : 0]), salt).toString("hex");
}

export const nowIso = (d = new Date()) => d.toISOString().replace(/\.\d{3}Z$/, "Z");

// Shards `bit` into two input shares and builds one signed envelope per tally.
// Returns { envelopes: [forTallyA, forTallyB], reportId, nonce, encodedShareBytes }.
export async function buildReports({ query, queryHashBytes, responderId, bit, commitment, privateKeyPem, sentAt, rng = randomBytes }) {
  const nonce = rng(vdaf.nonceSize);
  const rand = rng(vdaf.randSize);
  const { publicShare, inputShares } = await vdaf.shard(bit === 1, nonce, rand);
  if (publicShare.jointRandParts.length !== 0) throw new Error("unexpected joint randomness for Prio3Count");
  const reportId = rng(8).toString("hex");
  const queryHash = queryHashBytes.toString("hex");
  const envelopes = inputShares.map((share) => {
    const env = {
      schema: "common-cause-report/0.1",
      query_id: query.query_id,
      query_hash: queryHash,
      responder_id: responderId,
      report_id: reportId,
      nonce: b64u(nonce),
      public_share: "",
      input_share: encodeShareJson(share),
      commitment,
      sent_at: sentAt,
    };
    env.sig = signObject(env, privateKeyPem);
    return env;
  });
  return { envelopes, reportId, encodedShareBytes: inputShares.map((s) => vdaf.encodeInputShare(s)) };
}
