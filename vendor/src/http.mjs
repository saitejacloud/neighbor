// HTTP layer for the vendor: static site, JSON read endpoints, POST /mcp, test-only fault control.
import http from "node:http";
import { readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { handleMessage } from "./mcp.mjs";
import { records, FEED_ID } from "./feed.mjs";
import { ENTRIES } from "./changelog.mjs";

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".txt": "text/plain; charset=utf-8", ".woff2": "font/woff2", ".png": "image/png", ".ico": "image/x-icon" };
const PAGES = { "/": "index.html", "/changelog": "changelog.html", "/incidents": "incidents.html" };
// Public agent-site files other sites may read (skill's "Static hosting").
const PUBLIC_FILE = /^\/(agent-manifest\.json|[A-Za-z0-9_.-]+\.network\.json|links\.json|agent-mcp\.json|\.well-known\/[A-Za-z0-9_.-]+\.json)$/;
const MAX_BODY = 256 * 1024;

function send(res, status, body, headers = {}) {
  const data = typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, { "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store", ...(typeof body === "object" && !Buffer.isBuffer(body) ? { "Content-Type": "application/json; charset=utf-8" } : {}), ...headers });
  res.end(data);
}

async function readBody(req) {
  const chunks = [];
  let n = 0;
  for await (const c of req) { n += c.length; if (n > MAX_BODY) throw Object.assign(new Error("body too large"), { status: 413 }); chunks.push(c); }
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * @param {object} o
 * @param {import("./vendor.mjs").Vendor} o.vendor
 * @param {string} o.siteDir
 * @param {string} o.origin  this site's browser origin (for the well-known file)
 * @param {string[]} [o.extraOrigins] more origins allowed to file incidents (hosted equivalents)
 * @param {import("./fault.mjs").FaultMode|null} [o.fault] present only in test mode
 */
export function createServer({ vendor, siteDir, origin, extraOrigins = [], fault = null }) {
  const allowedOrigins = new Set([vendor.cohort.askerOrigin, ...extraOrigins]);

  function cors(req) {
    const o = req.headers.origin;
    const h = {
      "Access-Control-Allow-Headers": "content-type, mcp-session-id, mcp-protocol-version, accept",
      "Access-Control-Expose-Headers": "Mcp-Session-Id",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Max-Age": "600",
      Vary: "Origin",
    };
    // Read-only public tools and pages: any origin. The write tool re-checks the Origin itself.
    h["Access-Control-Allow-Origin"] = o && allowedOrigins.has(o) ? o : "*";
    return h;
  }

  async function serveStatic(req, res, pathname) {
    const rel = PAGES[pathname] ?? pathname.replace(/^\//, "");
    if (rel.split("/").some((seg) => seg === ".." || (seg.startsWith(".") && seg !== ".well-known"))) return send(res, 404, "Not found");
    let file;
    try {
      const root = await realpath(siteDir);
      file = await realpath(path.join(root, rel));
      if (file !== root && !file.startsWith(root + path.sep)) return send(res, 404, "Not found");
      const data = await readFile(file);
      const headers = { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" };
      if (PUBLIC_FILE.test(pathname)) headers["Access-Control-Allow-Origin"] = "*";
      return send(res, 200, data, headers);
    } catch {
      return send(res, 404, "Not found");
    }
  }

  async function handleMcp(req, res) {
    const headers = cors(req);
    let msg;
    try { msg = JSON.parse(await readBody(req)); } catch (e) {
      return send(res, e.status || 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, headers);
    }
    if (Array.isArray(msg)) return send(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Batches are not supported" } }, headers);
    const ctx = { browserOrigin: req.headers.origin || null, extraOrigins };
    const out = await handleMessage(msg, vendor, ctx);
    if (out.fault?.kind === "fail_before" || out.fault?.kind === "lose_response") return void req.socket.destroy();
    const respond = () => {
      if (res.destroyed || res.writableEnded) return;
      if (out.response === null) return send(res, 202, "", { ...headers, ...(out.headers || {}) });
      send(res, 200, out.response, { ...headers, ...(out.headers || {}) });
    };
    if (out.fault?.kind === "delay") { const t = setTimeout(respond, out.fault.delay_ms); t.unref?.(); res.on("close", () => clearTimeout(t)); return; }
    respond();
  }

  async function handleFaultControl(req, res) {
    // Never reachable from a browser: JSON content type forces a preflight, which gets no CORS headers.
    if (req.headers.origin) return send(res, 403, { ok: false, reason: "not from a browser" });
    if (req.method === "GET") return send(res, 200, { ok: true, fault: fault.describe() });
    if (req.method === "DELETE") return send(res, 200, { ok: true, fault: fault.clear() });
    if (req.method !== "POST" || !/^application\/json/i.test(req.headers["content-type"] || "")) return send(res, 415, { ok: false, reason: "POST application/json" });
    try { return send(res, 200, { ok: true, fault: fault.set(JSON.parse(await readBody(req))) }); } catch (e) { return send(res, 400, { ok: false, reason: String(e.message).slice(0, 200) }); }
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://127.0.0.1");
      const p = url.pathname;
      if (req.method === "OPTIONS") return send(res, 204, "", p === "/_test/fault" ? {} : cors(req));
      if (p === "/mcp") {
        if (req.method === "POST") return await handleMcp(req, res);
        return send(res, 405, { ok: false, reason: "POST /mcp" }, { ...cors(req), Allow: "POST, OPTIONS" });
      }
      if (p === "/_test/fault" && fault) return await handleFaultControl(req, res);
      if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "Method not allowed", { Allow: "GET, HEAD, POST, OPTIONS" });
      const pub = cors(req);
      if (p === "/status.json") return send(res, 200, vendor.status({ feed_id: FEED_ID }), pub);
      if (p === "/changelog.json") {
        const out = { ok: true, feed_id: FEED_ID, entries: [...ENTRIES].sort((a, b) => b.released_at.localeCompare(a.released_at)) };
        return send(res, 200, out, pub);
      }
      if (p === "/incidents.json") return send(res, 200, { ok: true, incidents: vendor.publicIncidents({ query_id: url.searchParams.get("query_id") || undefined }), test_mode: Boolean(fault) }, pub);
      if (p === `/feed/${FEED_ID}.json`) {
        const out = records({ from: url.searchParams.get("from"), to: url.searchParams.get("to"), pair: url.searchParams.get("pair") || undefined });
        return out.error ? send(res, 400, { ok: false, reason: out.error, code: out.code }, pub) : send(res, 200, { ok: true, feed_id: FEED_ID, records: out.records }, pub);
      }
      if (p === "/.well-known/common-cause.json") {
        return send(res, 200, { schema: "common-cause-wellknown/0.1", id: "vendor", role: "vendor", origin, signing_key: vendor.signer.publicKeyB64u }, { ...pub, "Access-Control-Allow-Origin": "*" });
      }
      return await serveStatic(req, res, p);
    } catch (e) {
      if (!res.headersSent) send(res, e.status || 500, { ok: false, reason: "server error" });
      else res.destroy();
    }
  });
  server.requestTimeout = 0;
  return server;
}
