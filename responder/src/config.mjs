// Loads the shared contract files and one responder's configuration.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { responderConfig } from "./cohort-config.mjs";

const here = dirname(fileURLToPath(import.meta.url));
export const RESPONDER_ROOT = join(here, "..");
export const CONTRACT_DIR = join(RESPONDER_ROOT, "..", "kit", "contract");

const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));

export const loadCohort = (dir = CONTRACT_DIR) => readJson(join(dir, "cohort.json"));
export const loadQuerySchema = (dir = CONTRACT_DIR) => readJson(join(dir, "query.schema.json"));

// Everything one responder instance needs, from cohort.json (ports, names) + its data dir.
// `NEIGHBOR_PORT` overrides the port for tests, as the contract allows.
export function loadResponderConfig(id, { cohort = loadCohort(), root = RESPONDER_ROOT, env = process.env, port } = {}) {
  return {
    ...responderConfig(cohort, id, {
      port: port ?? (env.NEIGHBOR_PORT ? Number(env.NEIGHBOR_PORT) : undefined),
      now: env.NEIGHBOR_NOW ? () => new Date(env.NEIGHBOR_NOW) : () => new Date(),
    }),
    monitorsFile: join(root, "data", id, "monitors.json"),
    // CONTRACT.md 5.1: NEIGHBOR_KEY_DIR / NEIGHBOR_STATE_DIR may be shared by every service in a harness
    // run, so file names carry the responder id.
    keysDir: env.NEIGHBOR_KEY_DIR || join(root, ".keys"),
    stateDir: env.NEIGHBOR_STATE_DIR || join(root, ".state"),
  };
}

export const loadMonitors = (file) => readJson(file);
