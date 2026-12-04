// Deploy-time only, NOT run by the build or tests. Sends one Worker's secrets with
// `wrangler secret put <NAME> --name <worker>`, value on stdin (never on the command line,
// never printed). Needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID in the environment.
//   node hosting/scripts/put-secrets.mjs <id> --yes
import { spawnSync } from "node:child_process";
import path from "node:path";
import { HOSTING_DIR, loadHostingConfig, workerName } from "../lib/config.mjs";
import { secretsFor } from "./keys.mjs";

const [id, yes] = process.argv.slice(2);
if (!id) { console.error("usage: put-secrets.mjs <id> --yes"); process.exit(2); }
const name = workerName(loadHostingConfig(), id);
const secrets = secretsFor(id);
if (yes !== "--yes") {
  console.log(`Would set ${Object.keys(secrets).join(", ")} on Worker ${name}. Re-run with --yes to do it.`);
  process.exit(0);
}
const wrangler = path.join(HOSTING_DIR, "node_modules", ".bin", "wrangler");
for (const [k, v] of Object.entries(secrets)) {
  const r = spawnSync(wrangler, ["secret", "put", k, "--name", name], { input: v, stdio: ["pipe", "inherit", "inherit"] });
  if (r.status !== 0) { console.error(`failed to set ${k} on ${name}`); process.exit(1); }
}
