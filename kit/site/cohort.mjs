// Cohort helpers: the origin map from kit/contract/cohort.json, shared by every Common
// Cause site, the generator and the launcher.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const COHORT_FILE = path.join(REPO_ROOT, "kit", "contract", "cohort.json");

/** Load cohort.json. */
export function loadCohort(file = COHORT_FILE) {
  return JSON.parse(readFileSync(file, "utf8"));
}

/**
 * Every origin in the cohort as one flat list, in launch order:
 * tallies first (responders submit to them), then vendor, responders, asker.
 * Each item: { id, role, origin, port, name, dir }, where dir is the service folder.
 */
export function listSites(cohort = loadCohort()) {
  const sites = [];
  for (const t of cohort.tallies) {
    sites.push({ ...t, role: "tally", name: t.id === "tally-a" ? "Tally A" : "Tally B", dir: "tally" });
  }
  sites.push({ ...cohort.vendor, role: "vendor", name: cohort.vendor.name || "Quillon Market Data", dir: "vendor" });
  for (const r of cohort.responders) sites.push({ ...r, role: "responder", dir: "responder" });
  sites.push({ ...cohort.asker, role: "asker", name: cohort.asker.name || "Ashgrove Outfitters", dir: "asker" });
  return sites;
}

/** Find one site by id (r1..r7, tally-a, tally-b, vendor, asker). */
export function findSite(id, cohort = loadCohort()) {
  const site = listSites(cohort).find((s) => s.id === id);
  if (!site) throw new Error(`Unknown NEIGHBOR_ID "${id}". Expected one of: ${listSites(cohort).map((s) => s.id).join(", ")}.`);
  return site;
}

/** The browser-facing MCP endpoint of a site, e.g. http://r3.neighbor.localhost:8713/mcp. */
export function mcpUrl(site) {
  return `${site.origin}/mcp`;
}

/** The server-to-server base of a site (Node needs no DNS for 127.0.0.1). */
export function internalBase(site) {
  return `http://127.0.0.1:${site.port}`;
}

/**
 * The URL other sites use to load this site's published network as a partner.
 *
 * The spec's build_network.mjs and check_partner.mjs accept plain http only on the hosts
 * localhost, 127.0.0.1 and [::1], not on *.localhost subdomains. So for the local demo a
 * partner network is addressed at http://127.0.0.1:<port>/<network>. The same server
 * answers there. Hosted, this becomes the site's https origin.
 */
export function localPartnerUrl(site, networkName) {
  // A hosted cohort (hosting/build.mjs) has https origins and no ports.
  if (site.port == null) return `${site.origin}/${networkName}`;
  return `http://127.0.0.1:${site.port}/${networkName}`;
}

/** Turn a display name into a network-safe slug: "Duskmere Freight" -> "duskmere_freight". */
export function slug(text) {
  return String(text).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}
