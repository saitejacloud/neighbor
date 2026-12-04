// Run one neighbor origin as: a site front on the cohort port (published agent bundle,
// /runtime/, /assistant.html, request log) + the service's own server.mjs on an internal
// port (everything else, including /mcp, is proxied to it unchanged). One process per origin.
//
//   NEIGHBOR_ID=r3 node kit/site/front.mjs
//
// The service entry is <service>/server.mjs; if it does not exist the front serves the
// bundle alone. The internal port is cohort port + NEIGHBOR_INTERNAL_PORT_OFFSET (default 1000).
// The process exits when its parent (scripts/start-all.mjs) dies, so no orphan keeps a port.
import { existsSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { REPO_ROOT, findSite } from "./cohort.mjs";
import { startSite } from "./site-server.mjs";

const id = process.env.NEIGHBOR_ID;
if (!id) {
  console.error("Set NEIGHBOR_ID (r1..r7, tally-a, tally-b, vendor, asker).");
  process.exit(2);
}
const site = findSite(id);
const publicPort = Number(process.env.NEIGHBOR_PORT || site.port);
const offset = Number(process.env.NEIGHBOR_INTERNAL_PORT_OFFSET || 1000);
const entry = process.env.NEIGHBOR_SERVICE_ENTRY || path.join(REPO_ROOT, site.dir, "server.mjs");

const parent = process.ppid;
setInterval(() => { if (process.ppid !== parent) process.exit(0); }, 500).unref();

if (existsSync(entry)) {
  const internalPort = publicPort + offset;
  process.env.NEIGHBOR_PORT = String(internalPort);
  // Services start when run directly (argv[1] is their file); make the import look so.
  process.argv[1] = entry;
  await import(pathToFileURL(entry).href);
  await startSite({ id, port: publicPort, upstreamPort: internalPort });
  console.log(`[${id}] front on ${publicPort} -> ${path.relative(REPO_ROOT, entry)} on 127.0.0.1:${internalPort}`);
} else {
  await startSite({ id, port: publicPort });
  console.log(`[${id}] placeholder: published bundle only (no ${path.relative(REPO_ROOT, entry)} yet)`);
}
