// Node-only wiring for the vendor: cohort and schema from kit/contract/, Ajv compiled at
// run time, the incident file under the state dir, the key file, static files from disk.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { readFile, realpath } from "node:fs/promises";
import { generateKeyPairSync } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Vendor, cohortView } from "./vendor.mjs";
import { signerFromPem } from "./keys.mjs";
import { fileBackend } from "../../kit/server/storage-file.mjs";
import { memoryBackend } from "../../kit/server/storage.mjs";
import { send } from "../../kit/server/http.mjs";

const require = createRequire(import.meta.url);
export const CONTRACT_DIR = fileURLToPath(new URL("../../kit/contract/", import.meta.url));

export function loadCohort() {
  return cohortView(JSON.parse(readFileSync(path.join(CONTRACT_DIR, "cohort.json"), "utf8")));
}

/** Ajv 2020 compile of the query schema (Workers use the build-time standalone version instead). */
export function compileQueryValidator() {
  const Ajv2020 = require("ajv/dist/2020.js").default;
  return new Ajv2020({ allErrors: false, strict: true }).compile(JSON.parse(readFileSync(path.join(CONTRACT_DIR, "query.schema.json"), "utf8")));
}

/** A Vendor with Node defaults: `stateDir` (incidents.json there) or memory, Ajv validator. */
export function createNodeVendor({ stateDir = null, ...rest }) {
  return new Vendor({ validateQuery: compileQueryValidator(), storage: stateDir ? fileBackend(path.join(stateDir, "incidents.json")) : memoryBackend(), ...rest });
}

/** The vendor's key file: made on first start in <keyDir>, mode 0600, never printed or committed. */
export function loadOrCreateSigner(keyDir) {
  const file = path.join(keyDir, "vendor-ed25519.pem");
  mkdirSync(keyDir, { recursive: true, mode: 0o700 });
  if (!existsSync(file)) {
    const { privateKey } = generateKeyPairSync("ed25519");
    writeFileSync(file, privateKey.export({ format: "pem", type: "pkcs8" }), { mode: 0o600 });
  }
  return signerFromPem(readFileSync(file, "utf8"));
}

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".txt": "text/plain; charset=utf-8", ".woff2": "font/woff2", ".png": "image/png", ".ico": "image/x-icon" };
const PAGES = { "/": "index.html", "/changelog": "changelog.html", "/incidents": "incidents.html" };
// Public agent-site files other sites may read (skill's "Static hosting").
const PUBLIC_FILE = /^\/(agent-manifest\.json|[A-Za-z0-9_.-]+\.network\.json|links\.json|agent-mcp\.json|\.well-known\/[A-Za-z0-9_.-]+\.json)$/;

/** Static files from `siteDir`, with path traversal and dot-file guards. */
export function nodeSiteAssets(siteDir) {
  return async (_request, pathname) => {
    const rel = PAGES[pathname] ?? pathname.replace(/^\//, "");
    if (rel.split("/").some((seg) => seg === ".." || (seg.startsWith(".") && seg !== ".well-known"))) return send(404, "Not found");
    try {
      const root = await realpath(siteDir);
      const file = await realpath(path.join(root, rel));
      if (file !== root && !file.startsWith(root + path.sep)) return send(404, "Not found");
      const headers = { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" };
      if (PUBLIC_FILE.test(pathname)) headers["Access-Control-Allow-Origin"] = "*";
      return send(200, new Uint8Array(await readFile(file)), headers);
    } catch {
      return send(404, "Not found");
    }
  };
}
