// Build one origin for Cloudflare Workers into hosting/dist/<id>/ (rebuildable, gitignored):
//   wrangler.json   Worker name <slug>-<id>, assets, Durable Object, service bindings, vars
//   entry.mjs       generated entry: hosted cohort + precompiled validator -> the Worker
//   cohort.json     cohort.json with the hosted origins (from hosting/config.json)
//   gen/            precompiled query validator
//   assets/         the published agent bundle (regenerated for the hosted origins), the
//                   runtime, the service's own pages, and a _headers file (CORS, CSP)
//   .dev.vars       only with --dev-keys: local secrets for `wrangler dev` (never committed)
//
//   node hosting/build.mjs <id> [--dev-keys] [--config-only]
//   npm run build:hosting -- <id>
//
// Needs the pinned spec checkout (CC_SPEC_DIR or ../agentic-web-spec) to regenerate bundles.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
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
    dynamicPaths: async () => (await import(pathToFileURL(path.join(REPO_ROOT, "vendor/src/app.mjs")).href)).DYNAMIC_PATHS.filter((p) => p !== "/_test/fault"),
  },
  ...Object.fromEntries(["tally-a", "tally-b"].map((id) => [id, {
    entry: "workers/tally.mjs",
    factory: "makeTallyWorker",
    durableObject: { binding: "TALLY", className: "TallyState" },
    entrypoints: ["TallyLink"],
    // /internal/* is not listed: it is never public (the leader uses the TallyLink entrypoint).
    dynamicPaths: async () => (await import(pathToFileURL(path.join(REPO_ROOT, "tally/lib/app.mjs")).href)).PUBLIC_PATHS,
    // The responders' public keys, pinned (a tally has no binding to the responders; they bind to it).
    vars: () => ({ CC_RESPONDER_KEYS: JSON.stringify(responderPublicKeys()) }),
  }])),
};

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

/** The wrangler config for one origin. */
export function wranglerConfig(cfg, id, { port, dynamicPaths, vars = {} }) {
  const conf = {
    $schema: "../../node_modules/wrangler/config-schema.json",
    name: workerName(cfg, id),
    main: "./entry.mjs",
    compatibility_date: cfg.compatibility_date,
    compatibility_flags: ["nodejs_compat"],
    workers_dev: true,
    preview_urls: false,
    assets: { directory: "./assets", binding: "ASSETS", html_handling: "auto-trailing-slash", not_found_handling: "none", run_worker_first: dynamicPaths },
    vars: { CC_NOW: cfg.scenario_now || "", ...vars },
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

function headersFile(publicPaths) {
  const lines = ["/*", "  X-Content-Type-Options: nosniff", "  Cache-Control: no-store", `  Content-Security-Policy: ${HOSTED_PAGE_CSP}`, ""];
  for (const p of publicPaths) lines.push(p, "  Access-Control-Allow-Origin: *", "");
  lines.push("/runtime/sandbox-worker.js", "  ! Content-Security-Policy", `  Content-Security-Policy: ${WORKER_CSP}`, "");
  return lines.join("\n");
}

export async function build(id, { devKeys = false, configOnly = false } = {}) {
  const cfg = loadHostingConfig();
  const raw = JSON.parse(readFileSync(path.join(REPO_ROOT, "kit/contract/cohort.json"), "utf8"));
  if (!originMap(cfg, raw).size || !DEPLOY_ORDER.includes(id)) throw new Error(`unknown origin id ${id}; expected one of ${DEPLOY_ORDER.join(", ")}`);
  const port = PORTED[id];
  if (!port && !configOnly) throw new Error(`${id} is not ported to Workers yet (see docs/hosting-port-plan.md); use --config-only`);
  const out = path.join(HOSTING_DIR, "dist", id);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const cohort = hostedCohort(cfg, raw);
  const dynamicPaths = port ? await port.dynamicPaths() : [];
  // Per-origin vars need local key material, so only a full build computes them.
  const vars = port?.vars && !configOnly ? port.vars() : {};
  writeFileSync(path.join(out, "wrangler.json"), JSON.stringify(wranglerConfig(cfg, id, { port, dynamicPaths, vars }), null, 2) + "\n");
  if (configOnly) return { out, origin: hostedOrigin(cfg, id) };

  writeFileSync(path.join(out, "cohort.json"), JSON.stringify(cohort, null, 2) + "\n");
  mkdirSync(path.join(out, "gen"), { recursive: true });
  const { queryValidatorSource } = await import(pathToFileURL(path.join(REPO_ROOT, "kit/contract/build-validator.mjs")).href);
  writeFileSync(path.join(out, "gen", "validate-query.mjs"), queryValidatorSource());
  const entryRel = path.relative(out, path.join(HOSTING_DIR, port.entry)).split(path.sep).join("/");
  writeFileSync(path.join(out, "entry.mjs"), [
    "// Generated by hosting/build.mjs. Do not edit.",
    'import validateQuery from "./gen/validate-query.mjs";',
    'import cohortRaw from "./cohort.json";',
    `import { ${port.factory} } from "${entryRel}";`,
    `const built = ${port.factory}({ cohortRaw, validateQuery, id: ${JSON.stringify(id)} });`,
    "export default built.worker;",
    `export const ${port.durableObject.className} = built.${port.durableObject.className};`,
    ...(port.entrypoints || []).map((name) => `export const ${name} = built.${name};`),
    "",
  ].join("\n"));

  // The published agent bundle, regenerated for the hosted origins by the same generator.
  const { generateOne } = await import(pathToFileURL(path.join(REPO_ROOT, "kit/site/generate.mjs")).href);
  const { listSites } = await import(pathToFileURL(path.join(REPO_ROOT, "kit/site/cohort.mjs")).href);
  const site = listSites(cohort).find((s) => s.id === id);
  const bundleRoot = path.join(out, "bundle");
  const gen = await generateOne(site, { cohort, outRoot: bundleRoot });
  if (gen.build.status !== 0) throw new Error(`build_network failed for ${id}:\n${gen.build.stdout}\n${gen.build.stderr}`);
  if (/^WARNING:/m.test(gen.build.stdout)) throw new Error(`build_network warnings for ${id}:\n${gen.build.stdout}`);

  const assets = path.join(out, "assets");
  mkdirSync(assets, { recursive: true });
  if (port.pagesDir) cpSync(path.join(REPO_ROOT, port.pagesDir), assets, { recursive: true });
  const bundleDir = path.join(bundleRoot, id);
  const publicPaths = [];
  for (const rel of walk(bundleDir)) {
    if (rel.startsWith("runtime")) continue;
    const target = rel === "index.html" ? "assistant.html" : rel;
    cpSync(path.join(bundleDir, rel), path.join(assets, target));
    if (!/\.html$/.test(rel)) publicPaths.push(`/${rel.split(path.sep).join("/")}`);
  }
  cpSync(path.join(REPO_ROOT, "runtime"), path.join(assets, "runtime"), { recursive: true, dereference: true });
  cpSync(path.join(REPO_ROOT, "kit/site/web"), path.join(assets, "cc-site"), { recursive: true });
  writeFileSync(path.join(assets, "_headers"), headersFile(publicPaths));
  rmSync(bundleRoot, { recursive: true, force: true });

  // No local origin may survive in what gets served.
  for (const rel of walk(assets).filter((f) => !f.startsWith("runtime"))) {
    const text = readFileSync(path.join(assets, rel), "utf8");
    if (/cc\.localhost|127\.0\.0\.1/.test(text) && !rel.startsWith("cc-site")) throw new Error(`local origin left in assets/${rel}`);
  }
  if (devKeys) writeFileSync(path.join(out, ".dev.vars"), devVars(id), { mode: 0o600 });
  return { out, origin: hostedOrigin(cfg, id), publicPaths };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const id = args.find((a) => !a.startsWith("--"));
  if (!id) { console.error("usage: node hosting/build.mjs <id> [--dev-keys] [--config-only]"); process.exit(2); }
  build(id, { devKeys: args.includes("--dev-keys"), configOnly: args.includes("--config-only") })
    .then((r) => console.log(`built ${id} -> ${path.relative(REPO_ROOT, r.out)} (${r.origin})`))
    .catch((e) => { console.error(String(e.message || e)); process.exit(1); });
}
