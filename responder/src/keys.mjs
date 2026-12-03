// Ed25519 identity of one responder. Generated at first start into <CC_KEY_DIR, default responder/.keys>/<id>.ed25519.pem
// (gitignored, mode 0600). The private key is never printed or returned by any tool.
import { generateKeyPairSync, createPublicKey } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function loadOrCreateKeys(keysDir, id) {
  mkdirSync(keysDir, { recursive: true, mode: 0o700 });
  const privFile = join(keysDir, `${id}.ed25519.pem`);
  const pubFile = join(keysDir, `${id}.ed25519.pub.json`);
  let privateKeyPem;
  if (existsSync(privFile)) {
    privateKeyPem = readFileSync(privFile, "utf8");
  } else {
    const { privateKey } = generateKeyPairSync("ed25519");
    privateKeyPem = privateKey.export({ type: "pkcs8", format: "pem" });
    writeFileSync(privFile, privateKeyPem, { mode: 0o600 });
  }
  const jwk = createPublicKey(privateKeyPem).export({ format: "jwk" });
  const publicKey = jwk.x; // base64url of the raw 32-byte public key
  // Public half for other services (public by design).
  writeFileSync(pubFile, JSON.stringify({ alg: "Ed25519", public_key: publicKey }) + "\n");
  return { privateKeyPem, publicKey };
}
