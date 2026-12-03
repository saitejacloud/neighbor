// Loads the shared contract files and one responder's configuration.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const RESPONDER_ROOT = join(here, "..");
export const CONTRACT_DIR = join(RESPONDER_ROOT, "..", "kit", "contract");

const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));

export const loadCohort = (dir = CONTRACT_DIR) => readJson(join(dir, "cohort.json"));
export const loadQuerySchema = (dir = CONTRACT_DIR) => readJson(join(dir, "query.schema.json"));

// Everything one responder instance needs, from cohort.json (ports, names) + its data dir.
// `CC_PORT` overrides the port for tests, as the contract allows.
export function loadResponderConfig(id, { cohort = loadCohort(), root = RESPONDER_ROOT, env = process.env, port } = {}) {
  const entry = cohort.responders.find((r) => r.id === id);
  if (!entry) throw new Error(`unknown responder id ${JSON.stringify(id)}; cohort has ${cohort.responders.map((r) => r.id).join(", ")}`);
  return {
    id,
    displayName: entry.name,
    origin: entry.origin,
    port: port ?? (env.CC_PORT ? Number(env.CC_PORT) : entry.port),
    feedId: cohort.feed_id,
    asker: cohort.asker,
    tallies: cohort.tallies.map((t) => ({ id: t.id, origin: t.origin, port: t.port })),
    monitorsFile: join(root, "data", id, "monitors.json"),
    // CONTRACT.md 5.1: CC_KEY_DIR / CC_STATE_DIR may be shared by every service in a harness
    // run, so file names carry the responder id.
    keysDir: env.CC_KEY_DIR || join(root, ".keys"),
    stateDir: env.CC_STATE_DIR || join(root, ".state"),
    now: env.CC_NOW ? () => new Date(env.CC_NOW) : () => new Date(),
  };
}

export const loadMonitors = (file) => readJson(file);
