// Site generator: turns a site definition into the origin's published agent bundle
// (sites/<id>/): <network>.hocon, agent-manifest.json, links.json, then runs the spec's
// build_network.mjs to write <network>.network.json, agent-mcp.json and the .well-known
// discovery files, with the spec's own validation.
//
//   node kit/site/generate.mjs            # (re)generate all 11 origins
//   node kit/site/generate.mjs --check    # verify every bundle is up to date and valid
//   node kit/site/generate.mjs --only r1,vendor
//
// Site definitions: <service>/site.def.mjs when it exists (owned by that service's stream),
// else kit/site/defs/<role>.mjs (defaults owned by S1). A definition module default-exports
// a function ({site, cohort, kit}) => definition (see docs/site-kit.md).
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import * as cohortKit from "./cohort.mjs";
import * as rules from "./rules.mjs";
import { skillScript, specDir } from "./spec.mjs";

const { REPO_ROOT, listSites, loadCohort } = cohortKit;
export const PROTOCOL = "nsdeploy";
export const DEFAULT_MODEL = "alibaba/qwen3.8-flash";
export const DEFAULT_ROUTER = "https://api.otari.ai/api/v1";

function originOf(value) {
  try {
    const u = new URL(value);
    return u.protocol === "http:" || u.protocol === "https:" ? u.origin : null;
  } catch { return null; }
}

/** Every origin the network's agents contact (MCP servers and partner networks). */
export function contactedOrigins(network) {
  const out = new Set();
  for (const a of network.tools || []) {
    for (const ref of a.tools || []) {
      const url = typeof ref === "string" ? ref : ref && ref.url;
      const o = url && originOf(url);
      if (o) out.add(o);
    }
  }
  return [...out].sort();
}

/** Read the skill template's shared replacement strings (partner_rules must match it). */
export async function templateStrings() {
  const { parseHocon } = await import(pathToFileURL(path.join(REPO_ROOT, "runtime", "hocon.js")).href);
  const text = readFileSync(path.join(specDir(), "skills", "agentify-website", "templates", "network.hocon"), "utf8").replace(/\r\n/g, "\n");
  return parseHocon(text).commondefs.replacement_strings;
}

/** Build the three authored files from a definition. Pure: returns {files: Map(path->text), network}. */
export function renderSite(def, outDir) {
  if (!Array.isArray(def.agents) || def.agents.length < 1) throw new Error(`${def.network}: needs at least one agent.`);
  const front = def.agents[0];
  const network = {
    metadata: { description: def.description, sample_queries: def.sampleQueries },
    llm_config: { model_name: def.model || DEFAULT_MODEL },
    max_steps: def.maxSteps || 12,
    cruse: { version: 1 },
  };
  if (def.linkLabels && Object.keys(def.linkLabels).length) network.link_labels = def.linkLabels;
  network.commondefs = {
    replacement_strings: {
      site_name: def.siteName,
      grounding_rules: rules.GROUNDING_RULES,
      cruse_rules: rules.CRUSE_RULES,
      ...(def.replacementStrings || {}),
    },
  };
  network.tools = def.agents;

  const allowed = [...new Set([...contactedOrigins(network), ...(def.extraAllowedPeers || [])])].sort();
  const manifest = {
    brand: def.brand,
    networks: [{
      name: def.network,
      front_man: front.name,
      hocon: `./${def.network}.network.json`,
      description: def.description,
      tags: ["agentified-website", "neighbor", `neighbor-${def.role}`],
      sample_queries: def.sampleQueries,
    }],
    llm_router: def.llmRouter || { base_url: DEFAULT_ROUTER, mock: false, byok_router: DEFAULT_ROUTER },
    allowed_peers: allowed,
    peer_policy: {
      mode: "closed",
      deny_origins: [],
      note: allowed.length
        ? "Contacts only the origins in allowed_peers, each after the visitor agrees on a card naming the origin and the request."
        : "Local agents only.",
    },
    agent_mcp: {
      protocol: `${PROTOCOL}-agent-mcp/v1`,
      network: def.network,
      front_man: front.name,
      available: false,
      reason: "The agent network is a static bundle. This origin's MCP server at /mcp exposes site tools (listed under neighbor.mcp), not the network.",
    },
    theme: { primary: def.theme || "#1f4e5f" },
    linking: {
      protocol: `${PROTOCOL}-link/v1`,
      exports: [{ network: def.network, front_man: front.name, aliases: [def.network, front.name], url: def.network }],
      imports: [],
      link_updates: { mode: "browser-local" },
    },
    deployment: {
      mode: "static",
      self_contained_runtime: true,
      browser_mock: false,
      direct_byok: true,
      direct_mcp_requires_cors: true,
      public_mcp_facade: false,
    },
  };
  if (def.actions) manifest.actions = def.actions;
  manifest.neighbor = {
    schema: "neighbor-site/0.1",
    id: def.id,
    role: def.role,
    origin: def.origin,
    mcp: def.mcp || null,
    contract: "kit/contract/CONTRACT.md",
  };

  const links = { version: 1, networks: { [def.network]: def.links || {} } };
  const header = [
    `# ${def.siteName}: neighbor ${def.role} site (${def.id}).`,
    "# Generated by kit/site/generate.mjs from the site definition. Edit the definition, not this file.",
    "# JSON is valid HOCON; this is the canonical source of the published network JSON.",
    "",
  ].join("\n");
  const files = new Map();
  files.set(path.join(outDir, `${def.network}.hocon`), `${header}${JSON.stringify(network, null, 2)}\n`);
  files.set(path.join(outDir, "agent-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  files.set(path.join(outDir, "links.json"), `${JSON.stringify(links, null, 2)}\n`);
  if (def.page !== false) files.set(path.join(outDir, "index.html"), renderPage(def, manifest));
  for (const [name, text] of Object.entries(def.files || {})) files.set(path.join(outDir, name), text);
  return { files, network, manifest };
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

/** A plain landing page (no script of its own) that names the site and its public agent files.
 *  Styles: shared tokens + site.css (kit/site/web/); the one inline rule is the site's brand
 *  colour from its manifest theme (the page CSP allows inline styles, not inline scripts). */
function renderPage(def, manifest) {
  const tools = (def.mcpTools || []).map((t) => `<li><code>${esc(t)}</code></li>`).join("");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${esc(def.siteName)} | neighbor</title>
<link rel="stylesheet" href="./neighbor-site/tokens.css">
<link rel="stylesheet" href="./neighbor-site/site.css">
<link rel="stylesheet" href="./neighbor-site/assistant.css">
<script type="module" src="./neighbor-site/assistant-mount.js"></script>
<style>:root{--brand:${esc(manifest.theme.primary)}}</style>
</head>
<body>
<a class="skip-link" href="#main">Skip to content</a>
<header class="site-header"><div class="wrap"><span class="site-name">${esc(def.siteName)}</span><span class="site-tag">Fictional company · neighbor demo</span></div></header>
<main id="main" class="wrap" tabindex="-1">
<h1>${esc(def.siteName)}</h1>
<p class="lede">${esc(def.pageText || def.description)}</p>
<p class="note"><strong>Fictional company, synthetic data.</strong> Part of the neighbor demo of the Worldwide Agentic Web MVP profile.</p>
<section class="card" aria-labelledby="open-heading">
<h2 id="open-heading">Open agentic website</h2>
<ul>
<li>Agent manifest: <a href="./agent-manifest.json">agent-manifest.json</a></li>
<li>Network: <a href="./${esc(def.network)}.network.json">${esc(def.network)}</a> (source <a href="./${esc(def.network)}.hocon">HOCON</a>)</li>
<li>Peer links: <a href="./links.json">links.json</a></li>
${def.mcp ? `<li>MCP server: <code>${esc(def.mcp)}</code> (Streamable HTTP, protocol 2025-06-18)</li>` : ""}
</ul>
</section>
${tools ? `<section class="card" aria-labelledby="tools-heading"><h2 id="tools-heading">Tools offered to browsers</h2><ul>${tools}</ul></section>` : ""}${def.pageExtra ? `\n<section class="card">${def.pageExtra}</section>` : ""}
<section id="assistant" class="assistant" aria-labelledby="assistant-heading">
<h2 id="assistant-heading">Ask ${esc(def.siteName)}</h2>
<p class="assistant-note">Your messages go to the LLM provider you choose in the settings below. Before this assistant contacts another site, it shows you that site and the request.</p>
<p id="assistant-status" role="status">Connecting the assistant… If this message stays, the assistant could not load. You can still use the page directly.</p>
<div id="agent-app">
<div data-ns-slot="header"></div>
<div class="assistant-panels"><div data-ns-slot="chat"></div><div data-ns-slot="agents"></div></div>
<div data-ns-slot="settings"></div>
</div>
</section>
</main>
</body>
</html>
`;
}

/** Load a site's definition function: <dir>/site.def.mjs, else kit/site/defs/<role>.mjs. */
export async function loadDefinition(site) {
  const own = path.join(REPO_ROOT, site.dir, "site.def.mjs");
  const fallback = path.join(REPO_ROOT, "kit", "site", "defs", `${site.role}.mjs`);
  const file = existsSync(own) ? own : fallback;
  const mod = await import(pathToFileURL(file).href);
  return { fn: mod.default, file };
}

/** Run the spec's build_network.mjs on one generated site. */
export function runBuild(outDir, networkName, { check = false } = {}) {
  const args = [
    skillScript("build_network.mjs"),
    path.join(outDir, `${networkName}.hocon`),
    "--manifest", path.join(outDir, "agent-manifest.json"),
    "--runtime", path.join(REPO_ROOT, "runtime"),
  ];
  if (check) args.push("--check");
  const r = spawnSync(process.execPath, args, { encoding: "utf8" });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, command: `node ${args.map((a) => path.relative(REPO_ROOT, a) || a).join(" ")}` };
}

export async function generateOne(site, { check = false, cohort = loadCohort(), outRoot = path.join(REPO_ROOT, "sites") } = {}) {
  const { fn, file } = await loadDefinition(site);
  const kit = { ...cohortKit, rules, templateStrings: await templateStrings() };
  const def = { id: site.id, role: site.role, origin: site.origin, ...(await fn({ site, cohort, kit })) };
  const outDir = path.join(outRoot, site.id);
  const { files } = renderSite(def, outDir);
  const problems = [];
  for (const [f, text] of files) {
    if (check) {
      const current = existsSync(f) ? readFileSync(f, "utf8") : null;
      if (current !== text) problems.push(`${path.relative(REPO_ROOT, f)} is ${current === null ? "missing" : "out of date"} (run: node kit/site/generate.mjs --only ${site.id})`);
    } else {
      mkdirSync(path.dirname(f), { recursive: true });
      writeFileSync(f, text);
    }
  }
  // A relative runtime/ link makes the bundle self-contained on disk, so the spec's own
  // build_network.mjs command works unmodified (its default --runtime is <site>/runtime).
  const link = path.join(outDir, "runtime");
  if (!check && !existsSync(link)) symlinkSync(path.relative(outDir, path.join(REPO_ROOT, "runtime")), link);
  if (check && !existsSync(link)) problems.push(`sites/${site.id}/runtime link is missing (run: node kit/site/generate.mjs --only ${site.id})`);
  const build = runBuild(outDir, def.network, { check });
  return { site, def, definitionFile: path.relative(REPO_ROOT, file), problems, build };
}

async function main(argv) {
  const check = argv.includes("--check");
  const onlyIdx = argv.indexOf("--only");
  const only = onlyIdx >= 0 ? new Set(String(argv[onlyIdx + 1] || "").split(",").filter(Boolean)) : null;
  const cohort = loadCohort();
  let failed = 0;
  for (const site of listSites(cohort)) {
    if (only && !only.has(site.id)) continue;
    const r = await generateOne(site, { check, cohort });
    const ok = r.build.status === 0 && r.problems.length === 0;
    const warnings = (r.build.stdout.match(/^WARNING: .*$/gm) || []);
    console.log(`${ok ? "OK  " : "FAIL"} ${site.id.padEnd(8)} ${r.def.network} (def: ${r.definitionFile})${warnings.length ? `, ${warnings.length} warning(s)` : ""}`);
    for (const p of r.problems) console.log(`     ${p}`);
    if (!ok || warnings.length || process.env.NEIGHBOR_VERBOSE) {
      console.log(r.build.stdout.split("\n").map((l) => `     ${l}`).join("\n"));
      if (r.build.stderr) console.log(r.build.stderr);
    }
    if (!ok) failed += 1;
  }
  return failed ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  process.exitCode = await main(process.argv.slice(2));
}
