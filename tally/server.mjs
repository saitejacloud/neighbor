#!/usr/bin/env node
// Start one tally: NEIGHBOR_ID=tally-a node tally/server.mjs   (or: node tally/server.mjs --id tally-b)
// Env (CONTRACT.md 5.1): NEIGHBOR_ID, NEIGHBOR_PORT, NEIGHBOR_KEY_DIR (default tally/.keys), NEIGHBOR_STATE_DIR
// (default tally/.state), NEIGHBOR_QUERY_WINDOW_SECONDS (default 180). Also NEIGHBOR_PEER_URL
// (leader -> helper base URL, default http://127.0.0.1:<helper port>).
import { startTally, DEFAULT_STATE_DIR } from "./lib/server.mjs";

const i = process.argv.indexOf("--id");
const id = i > 0 ? process.argv[i + 1] : process.env.NEIGHBOR_ID;
if (!["tally-a", "tally-b"].includes(id)) {
  console.error("usage: NEIGHBOR_ID=tally-a|tally-b node tally/server.mjs");
  process.exit(2);
}
const windowS = Number(process.env.NEIGHBOR_QUERY_WINDOW_SECONDS || 180);
if (!(windowS > 0)) { console.error("NEIGHBOR_QUERY_WINDOW_SECONDS must be > 0"); process.exit(2); }
const t = startTally({
  id,
  port: process.env.NEIGHBOR_PORT ? Number(process.env.NEIGHBOR_PORT) : undefined,
  keysDir: process.env.NEIGHBOR_KEY_DIR || undefined,
  stateDir: process.env.NEIGHBOR_STATE_DIR || DEFAULT_STATE_DIR,
  peerUrl: process.env.NEIGHBOR_PEER_URL || undefined,
  windowMs: windowS * 1000,
  tickMs: Math.min(1000, windowS * 250),
});
t.ready.then((url) => console.log(`${id} (${t.wellKnown.vdaf_role}) listening on ${url}`),
  (err) => { console.error(`${id} failed to start: ${err.message}`); process.exit(1); });
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => t.close().then(() => process.exit(0)));
