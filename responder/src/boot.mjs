// Shared start-up for server.mjs (one responder, NEIGHBOR_ID) and bin/responders.mjs (many).
import { existsSync } from "node:fs";
import { join } from "node:path";
import { loadCohort, loadResponderConfig, RESPONDER_ROOT } from "./config.mjs";
import { createNodeResponder } from "./node.mjs";
import { startResponderServer } from "./mcp-server.mjs";

export async function bootResponders(ids, { env = process.env, log = console.log } = {}) {
  const cohort = loadCohort();
  const siteDir = join(RESPONDER_ROOT, "site");
  const allowedOrigins = (env.NEIGHBOR_ALLOW_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  const handles = [];
  for (const id of ids) {
    const config = loadResponderConfig(id, { cohort, env });
    const responder = createNodeResponder(config);
    handles.push(await startResponderServer(responder, { siteDir: existsSync(siteDir) ? siteDir : undefined, allowedOrigins }));
    log(`${id} (${config.displayName}) listening on http://127.0.0.1:${config.port}  [${config.origin}]`);
  }
  const close = () => Promise.all(handles.map((h) => h.close()));
  for (const sig of ["SIGINT", "SIGTERM"]) process.once(sig, () => close().then(() => process.exit(0)));
  return { handles, close };
}
