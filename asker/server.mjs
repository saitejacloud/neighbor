#!/usr/bin/env node
// Ashgrove Outfitters (the asker site). Static server on 127.0.0.1 only.
// Serves public/, the shared contract files the page needs, and the site's own
// synthetic monitor data. No secrets, no proxying to other origins.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { extname, join, normalize, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { llmConfigFromEnv, proposeWithLlm } from "./llm-proposer.mjs";
import { askerPageCsp } from "./csp.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "public");
const contractDir = join(here, "../kit/contract");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon" };

export function loadCohort() {
  return JSON.parse(readFileSync(process.env.NEIGHBOR_COHORT_FILE || join(contractDir, "cohort.json"), "utf8"));
}

export function createAskerServer({ cohort = loadCohort(), env = process.env, fetchImpl } = {}) {
  const llm = llmConfigFromEnv(env);
  const others = [...cohort.responders, ...cohort.tallies, cohort.vendor].map((x) => x.origin);
  const csp = askerPageCsp(others);
  const routes = {
    "/contract/cohort.json": async () => JSON.stringify(cohort),
    "/contract/query.schema.json": () => readFile(join(contractDir, "query.schema.json")),
    "/data/own-monitors.json": () => readFile(join(here, "data/own-monitors.json")),
    // Browser-safe shared verifier owned by tally/ (CONTRACT.md 2.2.1), served as-is.
    "/shared/verify-result.mjs": () => readFile(join(here, "../tally/lib/verify-result.mjs")),
    // Shared design tokens (kit/site/web/). Behind the site front the front serves /neighbor-site/
    // itself; this route keeps the page styled when the asker server runs alone (tests, stubs).
    "/neighbor-site/tokens.css": () => readFile(join(here, "../kit/site/web/tokens.css")),
    // The embedded assistant's layout and mount script, for the same reason. Alone, this server has
    // no /runtime/ or agent bundle, so the assistant shows its could-not-load line and the steps work.
    "/neighbor-site/assistant.css": () => readFile(join(here, "../kit/site/web/assistant.css")),
    "/neighbor-site/assistant-mount.js": () => readFile(join(here, "../kit/site/web/assistant-mount.js")),
    "/neighbor-site/agent-check-marks.js": () => readFile(join(here, "../kit/site/web/agent-check-marks.js")),
    // Public, non-secret page settings. Never includes a key.
    "/config.json": async () => JSON.stringify({ scenario_now: env.NEIGHBOR_NOW || null, llm: llm ? { provider_host: new URL(llm.baseUrl).host, model: llm.model } : null }),
  };
  return createServer(async (req, res) => {
    const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
    const headers = { "Content-Security-Policy": csp, "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Cache-Control": "no-store" };
    if (req.method === "POST" && path === "/api/propose") {
      // Optional LLM path: maps symptom text to enum values only. Off unless a key is in env.
      if (!llm) { res.writeHead(404, headers); return res.end(); }
      if (req.headers.origin && req.headers.origin !== cohort.asker.origin && !/^http:\/\/127\.0\.0\.1:/.test(req.headers.origin)) { res.writeHead(403, headers); return res.end(); }
      let body = "";
      for await (const c of req) { body += c; if (body.length > 4000) { res.writeHead(413, headers); return res.end(); } }
      let out;
      try { out = await proposeWithLlm(String(JSON.parse(body).text || ""), llm, fetchImpl); }
      catch (err) { out = { ok: false, reason: "The model did not return usable values; use the picker." }; }
      res.writeHead(200, { ...headers, "Content-Type": TYPES[".json"] });
      return res.end(JSON.stringify(out));
    }
    if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405, headers); return res.end(); }
    try {
      let body, type;
      if (routes[path]) { body = await routes[path](); type = TYPES[extname(path)] || TYPES[".json"]; }
      else {
        const file = normalize(join(root, path === "/" ? "index.html" : path));
        if (!file.startsWith(root)) throw Object.assign(new Error("bad path"), { code: "ENOENT" });
        body = await readFile(file); type = TYPES[extname(file)] || "application/octet-stream";
      }
      res.writeHead(200, { ...headers, "Content-Type": type });
      res.end(req.method === "HEAD" ? undefined : body);
    } catch (err) {
      res.writeHead(err.code === "ENOENT" || err.code === "EISDIR" ? 404 : 500, headers);
      res.end("not found");
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const cohort = loadCohort();
  const port = Number(process.env.NEIGHBOR_PORT || cohort.asker.port);
  createAskerServer({ cohort }).listen(port, "127.0.0.1", () => console.log(`Ashgrove Outfitters (asker) on http://127.0.0.1:${port}  browser origin ${cohort.asker.origin}`));
}
