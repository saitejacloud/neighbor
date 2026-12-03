#!/usr/bin/env node
// Start one tally: CC_ID=tally-a node tally/server.mjs   (or: node tally/server.mjs --id tally-b)
// Env (CONTRACT.md 5.1): CC_ID, CC_PORT, CC_KEY_DIR (default tally/.keys), CC_STATE_DIR
// (default tally/.state), CC_QUERY_WINDOW_SECONDS (default 180). Also CC_PEER_URL
// (leader -> helper base URL, default http://127.0.0.1:<helper port>).
import { startTally, DEFAULT_STATE_DIR } from "./lib/server.mjs";

const i = process.argv.indexOf("--id");
const id = i > 0 ? process.argv[i + 1] : process.env.CC_ID;
if (!["tally-a", "tally-b"].includes(id)) {
  console.error("usage: CC_ID=tally-a|tally-b node tally/server.mjs");
  process.exit(2);
}
const windowS = Number(process.env.CC_QUERY_WINDOW_SECONDS || 180);
if (!(windowS > 0)) { console.error("CC_QUERY_WINDOW_SECONDS must be > 0"); process.exit(2); }
const t = startTally({
  id,
  port: process.env.CC_PORT ? Number(process.env.CC_PORT) : undefined,
  keysDir: process.env.CC_KEY_DIR || undefined,
  stateDir: process.env.CC_STATE_DIR || DEFAULT_STATE_DIR,
  peerUrl: process.env.CC_PEER_URL || undefined,
  windowMs: windowS * 1000,
  tickMs: Math.min(1000, windowS * 250),
});
t.ready.then((url) => console.log(`${id} (${t.wellKnown.vdaf_role}) listening on ${url}`),
  (err) => { console.error(`${id} failed to start: ${err.message}`); process.exit(1); });
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => t.close().then(() => process.exit(0)));
