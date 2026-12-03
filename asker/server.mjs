#!/usr/bin/env node
// Ashgrove Outfitters (the asker site). Static server on 127.0.0.1 only.
// Serves public/, the shared contract files the page needs, and the site's own
// synthetic monitor data. No secrets, no proxying to other origins.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { extname, join, normalize, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "public");
const contractDir = join(here, "../kit/contract");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon" };

export function loadCohort() {
  return JSON.parse(readFileSync(process.env.CC_COHORT_FILE || join(contractDir, "cohort.json"), "utf8"));
}

export function createAskerServer({ cohort = loadCohort() } = {}) {
  const others = [...cohort.responders, ...cohort.tallies, cohort.vendor].map((x) => x.origin);
  const csp = [
    "default-src 'self'", "script-src 'self'", "style-src 'self'", "img-src 'self' data:",
    "connect-src 'self' " + others.join(" "), "frame-ancestors 'none'", "base-uri 'none'", "form-action 'none'",
  ].join("; ");
  const routes = {
    "/contract/cohort.json": async () => JSON.stringify(cohort),
    "/contract/query.schema.json": () => readFile(join(contractDir, "query.schema.json")),
    "/data/own-monitors.json": () => readFile(join(here, "data/own-monitors.json")),
  };
  return createServer(async (req, res) => {
    const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
    const headers = { "Content-Security-Policy": csp, "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Cache-Control": "no-store" };
    if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405, headers); return res.end(); }
    try {
      let body, type;
      if (routes[path]) { body = await routes[path](); type = TYPES[".json"]; }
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
  const port = Number(process.env.CC_PORT || cohort.asker.port);
  createAskerServer({ cohort }).listen(port, "127.0.0.1", () => console.log(`Ashgrove Outfitters (asker) on http://127.0.0.1:${port}  browser origin ${cohort.asker.origin}`));
}
