// Key files under tally/.keys/ (gitignored). Created on first start, never printed.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes, generateKeyPairSync, createPrivateKey, createPublicKey, sign, verify } from "node:crypto";

export const DEFAULT_KEYS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", ".keys");

function loadOrCreate(path, make) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  try {
    writeFileSync(path, make(), { flag: "wx", mode: 0o600 });
  } catch (err) {
    if (err.code !== "EEXIST") throw err;
  }
  return readFileSync(path);
}

export function loadTallyKeys(id, dir = DEFAULT_KEYS_DIR) {
  const verifyKey = loadOrCreate(join(dir, "vdaf-verify-key"), () => randomBytes(16));
  if (verifyKey.length !== 16) throw new Error("vdaf-verify-key must be 16 bytes");
  const linkToken = loadOrCreate(join(dir, "tally-link-token"), () => randomBytes(32).toString("base64url")).toString("utf8").trim();
  const pem = loadOrCreate(join(dir, `${id}-ed25519.pem`),
    () => generateKeyPairSync("ed25519").privateKey.export({ format: "pem", type: "pkcs8" }));
  return { verifyKey, linkToken, signingKey: createPrivateKey(pem) };
}

export const publicKeyB64u = (privateKey) => createPublicKey(privateKey).export({ format: "jwk" }).x;
export const signB64u = (privateKey, bytes) => sign(null, bytes, privateKey).toString("base64url");

export function verifyB64u(publicB64u, bytes, sigB64u) {
  try {
    if (typeof sigB64u !== "string" || typeof publicB64u !== "string") return false;
    const key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: publicB64u }, format: "jwk" });
    return verify(null, bytes, key, Buffer.from(sigB64u, "base64url"));
  } catch { return false; }
}
