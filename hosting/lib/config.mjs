// The hosting config (hosting/config.json): the project slug and the workers.dev subdomain
// live there and nowhere else, so a rename is a one-line change. Node only (build time).
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const HOSTING_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const REPO_ROOT = path.resolve(HOSTING_DIR, "..");
const SLUG = /^[a-z][a-z0-9-]{0,40}[a-z0-9]$/;

/**
 * :param profile: a key of "profiles" in the file (e.g. "preview": another Worker name prefix, so a
 *   second, separate set of 11 Workers with its own Durable Objects). Default: NEIGHBOR_HOSTING_PROFILE.
 */
export function loadHostingConfig(file = path.join(HOSTING_DIR, "config.json"), profile = process.env.NEIGHBOR_HOSTING_PROFILE || "") {
  const { profiles = {}, ...rest } = JSON.parse(readFileSync(file, "utf8"));
  if (profile && !Object.hasOwn(profiles, profile)) throw new Error("hosting/config.json: no profile " + profile);
  const c = profile ? { ...rest, ...profiles[profile], profile } : rest;
  if (c.demo_sessions?.enabled) {
    for (const k of ["ttl_seconds", "per_day", "per_ip_per_day"]) if (!(Number.isInteger(c.demo_sessions[k]) && c.demo_sessions[k] > 0)) throw new Error("hosting/config.json: demo_sessions." + k + " must be a positive integer");
  }
  for (const k of ["slug", "workers_dev_subdomain", "workers_dev_subdomain_fallback"]) {
    if (typeof c[k] !== "string" || !SLUG.test(c[k])) throw new Error(`hosting/config.json: ${k} must be a lowercase DNS label`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(c.compatibility_date || "")) throw new Error("hosting/config.json: compatibility_date must be YYYY-MM-DD");
  return c;
}

/** The workers.dev subdomain in use (the fallback when use_fallback_subdomain is true). */
export const subdomain = (cfg) => (cfg.use_fallback_subdomain ? cfg.workers_dev_subdomain_fallback : cfg.workers_dev_subdomain);

/** Worker name for an origin id: <slug>-<id>, e.g. neighbor-tally-a. Must stay a DNS label (<= 63). */
export function workerName(cfg, id) {
  const n = `${cfg.slug}-${id}`;
  if (n.length > 63) throw new Error(`worker name too long: ${n}`);
  return n;
}

export const hostedOrigin = (cfg, id) => `https://${workerName(cfg, id)}.${subdomain(cfg)}.workers.dev`;

/** cohort.json with every origin replaced by its hosted origin and the local ports removed. */
export function hostedCohort(cfg, raw) {
  const c = structuredClone(raw);
  const fix = (site) => { site.origin = hostedOrigin(cfg, site.id); delete site.port; };
  fix(c.asker); fix(c.vendor);
  c.tallies.forEach(fix);
  c.responders.forEach(fix);
  return c;
}

/** Map of every local origin to its hosted origin (for scanning build output for leftovers). */
export function originMap(cfg, raw) {
  const out = new Map();
  const add = (s) => out.set(s.origin, hostedOrigin(cfg, s.id));
  add(raw.asker); add(raw.vendor); raw.tallies.forEach(add); raw.responders.forEach(add);
  return out;
}
