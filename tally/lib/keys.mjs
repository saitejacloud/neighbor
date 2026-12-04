// Key files under tally/.keys/ (gitignored). Created on first start, never printed. Node only;
// the signing helpers themselves are runtime-neutral (sign.mjs) and re-exported here.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes, generateKeyPairSync, createPrivateKey } from "node:crypto";
export { publicKeyB64u, signB64u, verifyB64u } from "./sign.mjs";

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
