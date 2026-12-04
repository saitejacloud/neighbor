import { generateKeyPairSync, createPrivateKey, createPublicKey, sign, verify, createHash, randomUUID, timingSafeEqual } from "node:crypto";
export default { async fetch() {
  const r = {};
  try { const { privateKey } = generateKeyPairSync("ed25519"); const pem = privateKey.export({format:"pem",type:"pkcs8"});
    const k = createPrivateKey(pem); const pub = createPublicKey(k); const sig = sign(null, Buffer.from("hi"), k);
    r.ed25519_sync = verify(null, Buffer.from("hi"), pub, sig); r.jwk = !!pub.export({format:"jwk"}).x;
  } catch (e) { r.ed25519_sync = "ERR " + e.message; }
  try { r.sha = createHash("sha256").update("a").digest("hex").slice(0,8); r.uuid = randomUUID().length; } catch(e){ r.sha="ERR "+e.message }
  try { const k = await crypto.subtle.generateKey("Ed25519", true, ["sign","verify"]); const s = await crypto.subtle.sign("Ed25519", k.privateKey, new TextEncoder().encode("x")); r.webcrypto_ed25519 = s.byteLength; } catch(e){ r.webcrypto_ed25519="ERR "+e.message }
  return Response.json(r);
}};
