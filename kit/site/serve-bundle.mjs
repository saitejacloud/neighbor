// Serve one origin's published bundle with no MCP tools yet (placeholder until the
// service's own server.mjs exists).  CC_ID=r1 node kit/site/serve-bundle.mjs
import { startSite } from "./site-server.mjs";

const id = process.env.CC_ID;
if (!id) {
  console.error("Set CC_ID (r1..r7, tally-a, tally-b, vendor, asker).");
  process.exit(2);
}
await startSite({ id });
console.log(`[${id}] placeholder: published bundle only, no MCP tools (the service has no server.mjs yet)`);
