// Local key material for the hosted Workers: generated on this machine, kept in
// hosting/.keys/ (gitignored, mode 0600), never printed. Used for `wrangler dev` through
// .dev.vars and, at deploy time, sent with `wrangler secret put` (see put-secrets.mjs).
//
// Secrets per Worker:
//   CC_SIGNING_KEY        Ed25519 private key, PKCS#8 DER, base64url (vendor, r1..r7, tally-a, tally-b)
//   CC_VDAF_VERIFY_KEY    16 random bytes, base64url, identical on tally-a and tally-b
//   CC_TALLY_LINK_TOKEN   32 random bytes, base64url, identical on tally-a and tally-b
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { HOSTING_DIR } from "../lib/config.mjs";

export const KEY_DIR = process.env.CC_HOSTING_KEY_DIR || path.join(HOSTING_DIR, ".keys");

function loadOrMake(name, make) {
  mkdirSync(KEY_DIR, { recursive: true, mode: 0o700 });
  const file = path.join(KEY_DIR, name);
  if (!existsSync(file)) { writeFileSync(file, make(), { mode: 0o600, flag: "wx" }); chmodSync(file, 0o600); }
  return readFileSync(file, "utf8").trim();
}

const ed25519 = () => generateKeyPairSync("ed25519").privateKey.export({ format: "der", type: "pkcs8" }).toString("base64url");

/** The secrets one Worker needs, as {NAME: value}. Values must never be logged. */
export function secretsFor(id) {
  const out = {};
  if (id !== "asker") out.CC_SIGNING_KEY = loadOrMake(`${id}.ed25519.pkcs8.b64u`, ed25519);
  if (id === "tally-a" || id === "tally-b") {
    out.CC_VDAF_VERIFY_KEY = loadOrMake("vdaf-verify-key.b64u", () => randomBytes(16).toString("base64url"));
    out.CC_TALLY_LINK_TOKEN = loadOrMake("tally-link-token.b64u", () => randomBytes(32).toString("base64url"));
  }
  return out;
}

/** .dev.vars text (dotenv) for `wrangler dev`. */
export function devVars(id) {
  return Object.entries(secretsFor(id)).map(([k, v]) => `${k}="${v}"`).join("\n") + "\n";
}
