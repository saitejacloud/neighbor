// Build one origin for Cloudflare Workers into hosting/dist/<id>/ (rebuildable, gitignored):
//   wrangler.json   Worker name <slug>-<id>, assets, Durable Object, service bindings, vars
//   entry.mjs       generated entry: hosted cohort + precompiled validator -> the Worker
//   cohort.json     cohort.json with the hosted origins (from hosting/config.json)
//   gen/            precompiled query validator
//   assets/         the published agent bundle (regenerated for the hosted origins), the
//                   runtime, the service's own pages, and a _headers file (CORS, CSP)
//   .dev.vars       only with --dev-keys: local secrets for `wrangler dev` (never committed)
//
//   node hosting/build.mjs <id> [--dev-keys] [--config-only | --static-only]
//   npm run build:hosting -- <id>
//
// Needs the pinned spec checkout (NEIGHBOR_SPEC_DIR or ../agentic-web-spec) to regenerate bundles.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { HOSTING_DIR, REPO_ROOT, hostedCohort, hostedOrigin, loadHostingConfig, originMap, workerName } from "./lib/config.mjs";
import { DEPLOY_ORDER, bindingName, peerEntrypoint, peersOf } from "./lib/bindings.mjs";
import { devVars, responderPublicKeys } from "./scripts/keys.mjs";

/** Origins ported so far, and how. The rest are listed in docs/hosting-port-plan.md. */
export const PORTED = {
  vendor: {
    entry: "workers/vendor.mjs",
    factory: "makeVendorWorker",
    durableObject: { binding: "VENDOR", className: "VendorState" },
    pagesDir: "vendor/site",
    validator: { allErrors: false },
    dynamicPaths: async () => (await import(pathToFileURL(path.join(REPO_ROOT, "vendor/src/app.mjs")).href)).DYNAMIC_PATHS.filter((p) => p !== "/_test/fault"),
  },
  // r1..r7: one template; each Worker bundles its own monitors file.
  ...Object.fromEntries(["r1", "r2", "r3", "r4", "r5", "r6", "r7"].map((id) => [id, {
    entry: "workers/responder.mjs",
    factory: "makeResponderWorker",
    durableObject: { binding: "RESPONDER", className: "ResponderState" },
    validator: { allErrors: true },
    data: (rid) => ({ monitors: `responder/data/${rid}/monitors.json`, querySchema: "kit/contract/query.schema.json" }),
    dynamicPaths: async () => (await import(pathToFileURL(path.join(REPO_ROOT, "responder/src/app.mjs")).href)).DYNAMIC_PATHS,
  }])),
  // The asker is static: its page, the contract files it reads, and a public config with the
  // LLM mode off. No script, no secrets (the optional /api/propose LLM proxy is not hosted).
  // The asker: its page, the contract files it reads, a public config with the LLM mode off, and
  // one dynamic path, POST /api/demo-session (per-visitor demo sessions, hosting/workers/asker.mjs).
  asker: {
    entry: "workers/asker.mjs",
    factory: "makeAskerWorker",
    durableObject: { binding: "GATE", className: "DemoGate" },
    pagesDir: "asker/public",
    extraAssets: askerExtras,
    validator: { allErrors: false },
    dynamicPaths: async () => ["/api/demo-session"],
  },
  ...Object.fromEntries(["tally-a", "tally-b"].map((id) => [id, {
    entry: "workers/tally.mjs",
    factory: "makeTallyWorker",
    durableObject: { binding: "TALLY", className: "TallyState" },
    entrypoints: ["TallyLink"],
    validator: { allErrors: true },
    // /internal/* is not listed: it is never public (the leader uses the TallyLink entrypoint).
    dynamicPaths: async () => (await import(pathToFileURL(path.join(REPO_ROOT, "tally/lib/app.mjs")).href)).PUBLIC_PATHS,
    // The responders' public keys, pinned (a tally has no binding to the responders; they bind to it).
    vars: () => ({ NEIGHBOR_RESPONDER_KEYS: JSON.stringify(responderPublicKeys()) }),
  }])),
};

/** The routes the asker's Node server computes, written as files, and the asker page's own headers. */
export function askerExtras({ cfg, cohort, assetsDir }) {
  const put = (rel, text) => { mkdirSync(path.dirname(path.join(assetsDir, rel)), { recursive: true }); writeFileSync(path.join(assetsDir, rel), text); };
  put("contract/cohort.json", JSON.stringify(cohort));
  put("contract/query.schema.json", readFileSync(path.join(REPO_ROOT, "kit/contract/query.schema.json"), "utf8"));
  put("data/own-monitors.json", readFileSync(path.join(REPO_ROOT, "asker/data/own-monitors.json"), "utf8"));
  // Browser-safe shared verifier owned by tally/ (CONTRACT.md 2.2.1), copied as-is.
  put("shared/verify-result.mjs", readFileSync(path.join(REPO_ROOT, "tally/lib/verify-result.mjs"), "utf8"));
  put("config.json", JSON.stringify({ scenario_now: cfg.scenario_now || null, llm: null, demo_sessions: Boolean(cfg.demo_sessions?.enabled) }));
  // Same policy as asker/server.mjs, with the hosted origins.
  const others = [...cohort.responders, ...cohort.tallies, cohort.vendor].map((x) => x.origin);
  const csp = ["default-src 'self'", "script-src 'self'", "style-src 'self'", "img-src 'self' data:",
    `connect-src 'self' ${others.join(" ")}`, "frame-ancestors 'none'", "base-uri 'none'", "form-action 'none'"].join("; ");
  const headers = [];
  for (const p of ["/", "/index.html"]) headers.push(p, "  ! Content-Security-Policy", `  Content-Security-Policy: ${csp}`, "");
  for (const p of ["/", "/index.html", "/app.css", "/js/*", "/contract/*", "/data/*", "/shared/*", "/config.json"]) headers.push(p, "  Referrer-Policy: no-referrer", "");
  return { headers };
}

const WORKER_CSP = "default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'";
/** The Node front's page CSP, minus the local demo hosts: hosted pages talk to https origins only. */
export const HOSTED_PAGE_CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data:", "font-src 'self'",
  "connect-src 'self' https:", "frame-src 'self' https:", "worker-src 'self' blob:", "object-src 'none'", "base-uri 'none'", "form-action 'self'",
].join("; ");

function walk(dir, base = dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p, base)); else out.push(path.relative(base, p));
  }
  return out;
}

/** Demo-session limits (hosting/config.json "demo_sessions"), as vars for the asker Worker. */
export function demoVars(cfg, id) {
  const d = cfg.demo_sessions;
  if (id !== "asker" || !d?.enabled) return {};
  return { NEIGHBOR_DEMO_TTL_SECONDS: String(d.ttl_seconds), NEIGHBOR_DEMO_PER_DAY: String(d.per_day), NEIGHBOR_DEMO_PER_IP_PER_DAY: String(d.per_ip_per_day) };
}

/** The wrangler config for one origin. */
export function wranglerConfig(cfg, id, { port, dynamicPaths, vars = {} }) {
  if (port?.assetsOnly) {
    // Static site only: no script, no bindings, no secrets.
    return {
      $schema: "../../node_modules/wrangler/config-schema.json",
      name: workerName(cfg, id), compatibility_date: cfg.compatibility_date, workers_dev: true, preview_urls: false,
      assets: { directory: "./assets", html_handling: "auto-trailing-slash", not_found_handling: "none" },
    };
  }
  const conf = {
    $schema: "../../node_modules/wrangler/config-schema.json",
    name: workerName(cfg, id),
    main: "./entry.mjs",
    compatibility_date: cfg.compatibility_date,
    compatibility_flags: ["nodejs_compat"],
    workers_dev: true,
    preview_urls: false,
    assets: { directory: "./assets", binding: "ASSETS", html_handling: "auto-trailing-slash", not_found_handling: "none", run_worker_first: dynamicPaths },
    vars: { NEIGHBOR_NOW: cfg.scenario_now || "", ...demoVars(cfg, id), ...vars },
    observability: { enabled: true },
  };
  const peers = peersOf(id);
  if (peers.length) {
    conf.services = peers.map((p) => {
      const entrypoint = peerEntrypoint(id, p);
      return { binding: bindingName(p), service: workerName(cfg, p), ...(entrypoint ? { entrypoint } : {}) };
    });
  }
  if (port?.durableObject) {
    conf.durable_objects = { bindings: [{ name: port.durableObject.binding, class_name: port.durableObject.className }] };
    conf.migrations = [{ tag: "v1", new_sqlite_classes: [port.durableObject.className] }];
  }
  return conf;
}

function headersFile(publicPaths, extraLines = []) {
  const lines = ["/*", "  X-Content-Type-Options: nosniff", "  Cache-Control: no-store", `  Content-Security-Policy: ${HOSTED_PAGE_CSP}`, ""];
  for (const p of publicPaths) lines.push(p, "  Access-Control-Allow-Origin: *", "");
  lines.push("/runtime/sandbox-worker.js", "  ! Content-Security-Policy", `  Content-Security-Policy: ${WORKER_CSP}`, "");
  lines.push(...extraLines);
  return lines.join("\n");
}

/**
 * The static site of one origin into `assetsDir`: the published agent bundle regenerated for
 * the hosted origins (its index.html becomes /assistant.html, and also / when the service
 * has no home page of its own), the service's own pages, the runtime, the site-kit web files,
 * and `_headers` (page CSP, CORS * on public agent files, the sandbox worker CSP).
 * Fails if a local origin is left in anything served. Needs the pinned spec checkout.
 */
export async function buildAssets(id, { cfg = loadHostingConfig(), cohort, assetsDir, port = PORTED[id] } = {}) {
  cohort ??= hostedCohort(cfg, JSON.parse(readFileSync(path.join(REPO_ROOT, "kit/contract/cohort.json"), "utf8")));
  const { generateOne } = await import(pathToFileURL(path.join(REPO_ROOT, "kit/site/generate.mjs")).href);
  const { listSites } = await import(pathToFileURL(path.join(REPO_ROOT, "kit/site/cohort.mjs")).href);
  const site = listSites(cohort).find((s) => s.id === id);
  if (!site) throw new Error(`unknown origin id ${id}`);
  const bundleRoot = mkdtempSync(path.join(tmpdir(), `neighbor-bundle-${id}-`));
  try {
    const gen = await generateOne(site, { cohort, outRoot: bundleRoot });
    if (gen.build.status !== 0) throw new Error(`build_network failed for ${id}:\n${gen.build.stdout}\n${gen.build.stderr}`);
    if (/^WARNING:/m.test(gen.build.stdout)) throw new Error(`build_network warnings for ${id}:\n${gen.build.stdout}`);

    rmSync(assetsDir, { recursive: true, force: true });
    mkdirSync(assetsDir, { recursive: true });
    if (port?.pagesDir) cpSync(path.join(REPO_ROOT, port.pagesDir), assetsDir, { recursive: true });
    const dynamicPaths = port?.dynamicPaths ? await port.dynamicPaths() : [];
    const ownIndex = existsSync(path.join(assetsDir, "index.html")) || dynamicPaths.includes("/");
    const bundleDir = path.join(bundleRoot, id);
    const publicPaths = [];
    for (const rel of walk(bundleDir)) {
      if (rel.startsWith("runtime")) continue;
      const src = path.join(bundleDir, rel);
      if (rel === "index.html") {
        cpSync(src, path.join(assetsDir, "assistant.html"));
        if (!ownIndex) cpSync(src, path.join(assetsDir, "index.html"));
        continue;
      }
      cpSync(src, path.join(assetsDir, rel));
      if (!/\.html$/.test(rel)) publicPaths.push(`/${rel.split(path.sep).join("/")}`);
    }
    cpSync(path.join(REPO_ROOT, "runtime"), path.join(assetsDir, "runtime"), { recursive: true, dereference: true });
    cpSync(path.join(REPO_ROOT, "kit/site/web"), path.join(assetsDir, "neighbor-site"), { recursive: true });
    const extra = port?.extraAssets ? await port.extraAssets({ id, cfg, cohort, assetsDir }) : {};
    writeFileSync(path.join(assetsDir, "_headers"), headersFile(publicPaths, extra.headers || []));

    for (const rel of walk(assetsDir).filter((f) => !f.startsWith("runtime") && !f.startsWith("neighbor-site"))) {
      const text = readFileSync(path.join(assetsDir, rel), "utf8");
      if (/neighbor\.localhost|127\.0\.0\.1/.test(text)) throw new Error(`local origin left in assets/${rel}`);
    }
    return { publicPaths, ownIndex };
  } finally {
    rmSync(bundleRoot, { recursive: true, force: true });
  }
}

/** The generated Worker entry: hosted cohort, precompiled validator, data files -> the factory. */
function entrySource(out, id, port) {
  const rel = (p) => {
    const r = path.relative(out, p).split(path.sep).join("/");
    return r.startsWith(".") ? r : `./${r}`;
  };
  const data = Object.entries(port.data ? port.data(id) : {});
  return [
    "// Generated by hosting/build.mjs. Do not edit.",
    'import validateQuery from "./gen/validate-query.mjs";',
    'import cohortRaw from "./cohort.json";',
    ...data.map(([name, file], i) => `import data${i} from "${rel(path.join(REPO_ROOT, file))}";`),
    `import { ${port.factory} } from "${rel(path.join(HOSTING_DIR, port.entry))}";`,
    `const data = { ${data.map(([name], i) => `${JSON.stringify(name)}: data${i}`).join(", ")} };`,
    `const built = ${port.factory}({ id: ${JSON.stringify(id)}, cohortRaw, validateQuery, data });`,
    "export default built.worker;",
    ...(port.durableObject ? [`export const ${port.durableObject.className} = built.${port.durableObject.className};`] : []),
    ...(port.entrypoints || []).map((name) => `export const ${name} = built.${name};`),
    "",
  ].join("\n");
}

/**
 * Build one origin into hosting/dist/<id>/.
 *   configOnly: only wrangler.json (works for every id; used by the config tests).
 *   outDir:     where to write (default hosting/dist/<id>); extraVars: more plain vars (local runs).
 *   staticOnly: an assets-only Worker with the origin's static site (for origins not ported
 *               yet; never deploy one of those in place of the real service).
 */
export async function build(id, { devKeys = false, configOnly = false, staticOnly = false, outDir = null, extraVars = {} } = {}) {
  const cfg = loadHostingConfig();
  const raw = JSON.parse(readFileSync(path.join(REPO_ROOT, "kit/contract/cohort.json"), "utf8"));
  if (!originMap(cfg, raw).size || !DEPLOY_ORDER.includes(id)) throw new Error(`unknown origin id ${id}; expected one of ${DEPLOY_ORDER.join(", ")}`);
  const port = staticOnly ? { assetsOnly: true, ...(PORTED[id]?.assetsOnly ? PORTED[id] : {}) } : PORTED[id];
  if (!port && !configOnly) throw new Error(`${id} is not ported to Workers yet (see docs/hosting-port-plan.md); use --config-only or --static-only`);
  const out = outDir ?? (cfg.profile ? path.join(HOSTING_DIR, "dist", cfg.profile, id) : path.join(HOSTING_DIR, "dist", id));
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const cohort = hostedCohort(cfg, raw);
  const dynamicPaths = port?.dynamicPaths ? await port.dynamicPaths() : [];
  // Per-origin vars need local key material, so only a full build computes them.
  const vars = { ...(port?.vars && !configOnly ? port.vars() : {}), ...extraVars };
  writeFileSync(path.join(out, "wrangler.json"), JSON.stringify(wranglerConfig(cfg, id, { port, dynamicPaths, vars }), null, 2) + "\n");
  if (configOnly) return { out, origin: hostedOrigin(cfg, id) };

  if (!port.assetsOnly) {
    writeFileSync(path.join(out, "cohort.json"), JSON.stringify(cohort, null, 2) + "\n");
    mkdirSync(path.join(out, "gen"), { recursive: true });
    const { queryValidatorSource } = await import(pathToFileURL(path.join(REPO_ROOT, "kit/contract/build-validator.mjs")).href);
    writeFileSync(path.join(out, "gen", "validate-query.mjs"), queryValidatorSource(port.validator || {}));
    writeFileSync(path.join(out, "entry.mjs"), entrySource(out, id, port));
  }
  const { publicPaths } = await buildAssets(id, { cfg, cohort, assetsDir: path.join(out, "assets"), port });
  if (devKeys && !port.assetsOnly) writeFileSync(path.join(out, ".dev.vars"), devVars(id), { mode: 0o600 });
  return { out, origin: hostedOrigin(cfg, id), publicPaths };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const id = args.find((a) => !a.startsWith("--"));
  if (!id) { console.error("usage: node hosting/build.mjs <id> [--dev-keys] [--config-only | --static-only]"); process.exit(2); }
  build(id, { devKeys: args.includes("--dev-keys"), configOnly: args.includes("--config-only"), staticOnly: args.includes("--static-only") })
    .then((r) => console.log(`built ${id} -> ${path.relative(REPO_ROOT, r.out)} (${r.origin})`))
    .catch((e) => { console.error(String(e.message || e)); process.exit(1); });
}
