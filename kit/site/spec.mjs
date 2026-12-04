// Where the pinned agentic-web spec checkout lives (for build_network.mjs and
// check_partner.mjs). Order: $NEIGHBOR_SPEC_DIR, then ../agentic-web-spec next to the repo.
import { existsSync } from "node:fs";
import path from "node:path";
import { REPO_ROOT } from "./cohort.mjs";

export const SPEC_COMMIT = "d6d15911048b46b74f7e5a212ebc55b3daf97951";

export function specDir() {
  const candidates = [
    process.env.NEIGHBOR_SPEC_DIR,
    path.resolve(REPO_ROOT, "..", "agentic-web-spec"),
  ].filter(Boolean);
  for (const dir of candidates) {
    if (existsSync(path.join(dir, "skills", "agentify-website", "scripts", "build_network.mjs"))) return dir;
  }
  throw new Error(`The agentic-web spec checkout was not found. Clone it at ${SPEC_COMMIT} next to the repo or set NEIGHBOR_SPEC_DIR. Tried: ${candidates.join(", ")}`);
}

export function skillScript(name) {
  return path.join(specDir(), "skills", "agentify-website", "scripts", name);
}

/** True when the pinned spec checkout can be found (the two spec-check tests skip without it). */
export function specAvailable() {
  try { specDir(); return true; } catch { return false; }
}
