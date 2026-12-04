import { shardBit, rebuildInputShare, prepInit, encodePrepShare, decodePrepShare, prepCombine, prepFinish, aggregate, decodeNonce } from "../../tally/lib/vdaf.mjs";
export default {
  async fetch() {
    const t0 = Date.now();
    const bits = [1,1,0,1,0,1,0];
    const verifyKey = crypto.getRandomValues(new Uint8Array(16));
    const out0 = [], out1 = [];
    for (const b of bits) {
      const s = await shardBit(b);
      const nonce = decodeNonce(s.nonce);
      const sh0 = await rebuildInputShare(s.input_shares[0], 0);
      const sh1 = await rebuildInputShare(s.input_shares[1], 1);
      const p0 = await prepInit(Buffer.from(verifyKey), 0, nonce, sh0);
      const p1 = await prepInit(Buffer.from(verifyKey), 1, nonce, sh1);
      const ps0 = decodePrepShare(encodePrepShare(p0.preparationShare));
      const ps1 = decodePrepShare(encodePrepShare(p1.preparationShare));
      const msg = await prepCombine([ps0, ps1]);
      if (msg === null) throw new Error("proof rejected");
      out0.push(prepFinish(p0.preparationState, msg)); out1.push(prepFinish(p1.preparationState, msg));
    }
    const a0 = aggregate(out0), a1 = aggregate(out1);
    const count = Number((BigInt(a0) + BigInt(a1)) % 18446744069414584321n);
    return Response.json({ count, ms: Date.now() - t0 });
  }
};
