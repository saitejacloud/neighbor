// Responder-side helper: build the two signed report envelopes for one answer
// (CONTRACT.md 3.2 and 3.3). Responders may use this or their own code; the tally
// verifies the same canonical bytes either way.
import { createHash, randomBytes } from "node:crypto";
import { signedBytes, queryHash, utcSeconds } from "./codec.mjs";
import { shardBit } from "./vdaf.mjs";
import { signB64u } from "./sign.mjs";

export function commit(queryHashHex, bit, salt = randomBytes(32)) {
  const c = createHash("sha256").update(Buffer.from(queryHashHex, "hex")).update(Buffer.of(bit)).update(salt).digest("hex");
  return { commitment: c, salt };
}

export async function buildReports({ query, responder_id, bit, privateKey, now = Date.now() }) {
  const query_hash = queryHash(query);
  const { commitment, salt } = commit(query_hash, bit);
  const shards = await shardBit(bit);
  const report_id = randomBytes(8).toString("hex");
  const sent_at = utcSeconds(now);
  const reports = shards.input_shares.map((input_share) => {
    const r = { schema: "common-cause-report/0.1", query_id: query.query_id, query_hash, responder_id, report_id,
      nonce: shards.nonce, public_share: "", input_share, commitment, sent_at };
    r.sig = signB64u(privateKey, signedBytes(r));
    return r;
  });
  return { reports, commitment, salt, report_id, query_hash, encoded: shards.encoded };
}
