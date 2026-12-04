// The shared neighbor site server: one Node http server per origin that
//  - serves the origin's published agent bundle (sites/<id>/: agent-manifest.json, the
//    network JSON, links.json, agent-mcp.json, .well-known/*) with
//    Access-Control-Allow-Origin: * on the public agent artifacts only (spec 3.3/3.4),
//    never with credentials;
//  - serves the browser runtime at /runtime/ (the repo's runtime/ copy) and any extra
//    static roots (e.g. asker/web/);
//  - answers MCP at POST /mcp with CORS for the allowed browser origins, including
//    Access-Control-Expose-Headers: Mcp-Session-Id (contract section 2);
//  - mounts extra routes (e.g. /.well-known/neighbor.json, /internal/prep);
//  - binds 127.0.0.1 only and refuses unexpected Host headers (DNS rebinding guard).
//
// Usage from a service's server.mjs:
//   import { startSite } from "../kit/site/site-server.mjs";
//   await startSite({ id: process.env.NEIGHBOR_ID, tools: [...], routes: {...} });
import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { readFile, realpath, stat } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { McpServer } from "./mcp-server.mjs";
import { REPO_ROOT, findSite, loadCohort } from "./cohort.mjs";

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".woff2": "font/woff2",
  ".hocon": "text/plain; charset=utf-8",
};

const WORKER_CSP = "default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'";

/** CSP for HTML pages: own scripts only, model/MCP calls allowed to https and local demo hosts. */
export const DEFAULT_PAGE_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self' https: http://127.0.0.1:* http://localhost:* http://*.neighbor.localhost:*",
  "frame-src 'self' http://127.0.0.1:* http://localhost:* http://*.neighbor.localhost:*",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
].join("; ");

const MCP_ALLOW_HEADERS = "content-type, mcp-session-id, mcp-protocol-version, accept, last-event-id";

/**
 * Start one origin.
 *
 * :param id: cohort id (r1..r7, tally-a, tally-b, vendor, asker) or a custom id with `site`.
 * :param site: optional explicit {id, origin, port} (used by the hello example and tests).
 * :param port: listen port (default: NEIGHBOR_PORT env, then the cohort port).
 * :param publicDir: the published bundle (default sites/<id>/).
 * :param roots: extra static folders searched after publicDir (e.g. asker/web).
 * :param tools: MCP tools (see mcp-server.mjs). With none, /mcp still answers initialize.
 * :param mcpOrigins: browser origins allowed to call /mcp, or "*" (read-only public tools
 *   only). Default: the asker origin and this site's own origin.
 * :param routes: { "METHOD /path": async (req, res, ctx) => void } extra handlers.
 *   A route with `{ public: true, handler }` gets Access-Control-Allow-Origin: *.
 * :param logFile: JSONL request log (default: $NEIGHBOR_LOG_DIR/<id>.jsonl when NEIGHBOR_LOG_DIR is set).
 *   Logs header names/flags only, never header values except Origin.
 * :param csp: CSP for HTML pages (false to disable).
 */
export async function startSite(options = {}) {
  const handlerApi = createSiteHandler(options);
  const server = http.createServer((req, res) => {
    handlerApi.handle(req, res).catch((error) => {
      if (!res.headersSent) {
        res.writeHead(500, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
      }
      res.end("Internal error");
      handlerApi.logLine({ event: "error", message: String(error && error.message) });
    });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(handlerApi.port, "127.0.0.1", resolve);
  });
  const port = server.address().port;
  const quiet = options.quiet || process.env.NEIGHBOR_QUIET === "1";
  if (!quiet) console.log(`[${handlerApi.site.id}] listening on http://127.0.0.1:${port} (browser origin ${handlerApi.site.origin})`);
  return {
    server,
    port,
    site: handlerApi.site,
    mcp: handlerApi.mcp,
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); }),
  };
}

/** Build the request handler without listening (for tests and custom servers). */
export function createSiteHandler(options = {}) {
  const cohort = options.cohort || (options.site ? null : loadCohort());
  const site = options.site || findSite(options.id || process.env.NEIGHBOR_ID, cohort);
  const port = Number(options.port ?? process.env.NEIGHBOR_PORT ?? site.port);
  const publicDir = path.resolve(options.publicDir || path.join(REPO_ROOT, "sites", site.id));
  const roots = [publicDir, ...(options.roots || []).map((r) => path.resolve(r))];
  const runtimeDir = path.resolve(options.runtimeDir || path.join(REPO_ROOT, "runtime"));
  const webDir = path.join(REPO_ROOT, "kit", "site", "web");
  const mcp = options.mcpServer || new McpServer({ name: `neighbor-${site.id}`, tools: options.tools || [] });
  const askerOrigin = cohort ? cohort.asker.origin : null;
  const mcpOrigins = options.mcpOrigins === "*" ? "*" : new Set(options.mcpOrigins || [askerOrigin, site.origin].filter(Boolean));
  const routes = options.routes || {};
  const csp = options.csp === false ? null : (options.csp || DEFAULT_PAGE_CSP);
  let logFile = options.logFile || null;
  if (!logFile && process.env.NEIGHBOR_LOG_DIR) {
    mkdirSync(process.env.NEIGHBOR_LOG_DIR, { recursive: true });
    logFile = path.join(process.env.NEIGHBOR_LOG_DIR, `${site.id}.jsonl`);
  }

  const allowedHosts = new Set([
    `127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`,
    new URL(site.origin).host,
    ...(options.extraHosts || []),
  ]);

  function logLine(record) {
    if (!logFile) return;
    try { appendFileSync(logFile, `${JSON.stringify({ time: new Date().toISOString(), site: site.id, ...record })}\n`); } catch { /* logging must never break a request */ }
  }

  function logRequest(req, urlPath, status, extra = {}) {
    const cookies = String(req.headers.cookie || "").split(";").map((p) => p.split("=")[0].trim()).filter(Boolean);
    logLine({
      method: req.method, path: urlPath, status,
      origin: req.headers.origin || null,
      authorization: req.headers.authorization !== undefined,
      cookies,
      ...extra,
    });
  }

  function send(req, res, urlPath, status, headers, body, extra) {
    headers["Cache-Control"] = "no-store";
    headers["X-Content-Type-Options"] = "nosniff";
    const buf = body == null ? Buffer.alloc(0) : Buffer.isBuffer(body) ? body : Buffer.from(String(body));
    headers["Content-Length"] = buf.length;
    logRequest(req, urlPath, status, extra);
    res.writeHead(status, headers);
    res.end(req.method === "HEAD" ? undefined : buf);
  }

  async function publicPaths() {
    const paths = new Set(["/agent-manifest.json", "/links.json", "/agent-mcp.json"]);
    try {
      const manifest = JSON.parse(await readFile(path.join(publicDir, "agent-manifest.json"), "utf8"));
      for (const entry of manifest.networks || []) {
        const file = entry && typeof entry.hocon === "string" ? entry.hocon : "";
        if (file && !/^[a-z][a-z0-9+.-]*:/i.test(file)) paths.add(`/${file.replace(/^(\.\/|\/)+/, "")}`);
      }
      const match = String((manifest.linking || {}).protocol || "").match(/^([a-z][a-z0-9-]*)-link\/v1$/);
      if (match) {
        paths.add(`/.well-known/${match[1]}.json`);
        paths.add(`/.well-known/${match[1]}-agent.json`);
      }
    } catch { /* no manifest yet */ }
    for (const [key, route] of Object.entries(routes)) {
      if (route && route.public) paths.add(key.split(" ")[1]);
    }
    return paths;
  }

  // Site action modules named by the manifest (actions.module / actions.modules) belong to
  // the bundle: the front serves them, same-origin only (no CORS header).
  async function actionModulePaths() {
    const out = new Set();
    try {
      const a = JSON.parse(await readFile(path.join(publicDir, "agent-manifest.json"), "utf8")).actions || {};
      for (const m of [a.module, ...(a.modules || [])]) {
        if (typeof m === "string" && !/^[a-z][a-z0-9+.-]*:/i.test(m)) out.add(`/${m.replace(/^(\.\/|\/)+/, "")}`);
      }
    } catch { /* no manifest or no actions */ }
    return out;
  }

  async function resolveIn(root, decoded) {
    if (decoded.includes("\0")) return null;
    const target = path.resolve(root, `.${path.sep}${decoded}`);
    const inside = (p) => p === root || p.startsWith(`${root}${path.sep}`);
    if (!inside(target)) return null;
    try {
      const real = await realpath(target);
      const realRoot = await realpath(root).catch(() => root);
      if (!(real === realRoot || real.startsWith(`${realRoot}${path.sep}`))) return null;
      const info = await stat(real);
      if (info.isDirectory()) {
        const index = path.join(real, "index.html");
        return existsSync(index) ? index : null;
      }
      return real;
    } catch {
      return null;
    }
  }

  async function findFile(urlPath) {
    let decoded;
    try { decoded = decodeURIComponent(urlPath); } catch { return null; }
    if (decoded.startsWith("/runtime/")) return resolveIn(runtimeDir, decoded.slice("/runtime".length));
    if (decoded.startsWith("/neighbor-site/")) return resolveIn(webDir, decoded.slice("/neighbor-site".length));
    // Hidden files and source HOCON stay private except .well-known.
    const parts = decoded.split("/").filter(Boolean);
    if (parts.some((p) => p.startsWith(".") && p !== ".well-known")) return null;
    for (const root of roots) {
      const file = await resolveIn(root, decoded);
      if (file) return file;
    }
    return null;
  }

  function mcpCors(origin) {
    if (!origin) return { allowed: true, headers: {} };
    const ok = mcpOrigins === "*" || mcpOrigins.has(origin);
    if (!ok) return { allowed: false, headers: { Vary: "Origin" } };
    return {
      allowed: true,
      headers: {
        "Access-Control-Allow-Origin": mcpOrigins === "*" ? "*" : origin,
        "Access-Control-Allow-Methods": "POST, GET, DELETE, OPTIONS",
        "Access-Control-Allow-Headers": MCP_ALLOW_HEADERS,
        "Access-Control-Expose-Headers": "Mcp-Session-Id",
        "Access-Control-Max-Age": "600",
        Vary: "Origin",
      },
    };
  }

  async function readBody(req, limit = 1024 * 1024) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > limit) throw Object.assign(new Error("Body too large"), { status: 413 });
      chunks.push(chunk);
    }
    return Buffer.concat(chunks).toString("utf8");
  }

  async function handleMcp(req, res, urlPath) {
    const origin = req.headers.origin || null;
    const cors = mcpCors(origin);
    if (req.method === "OPTIONS") {
      return send(req, res, urlPath, cors.allowed ? 204 : 403, { ...cors.headers }, null, { mcp: "preflight", allowed: cors.allowed });
    }
    if (!cors.allowed) {
      return send(req, res, urlPath, 403, { "Content-Type": "application/json", ...cors.headers },
        JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32001, message: `Origin ${origin} is not allowed to call this MCP server.` } }),
        { mcp: "denied-origin" });
    }
    if (req.method === "GET") {
      return send(req, res, urlPath, 405, { Allow: "POST, DELETE, OPTIONS", ...cors.headers }, "This server does not offer an SSE stream.");
    }
    if (req.method === "DELETE") {
      const sid = req.headers["mcp-session-id"];
      if (sid) mcp.sessions.delete(sid);
      return send(req, res, urlPath, 200, { ...cors.headers }, null, { mcp: "session-end" });
    }
    if (req.method !== "POST") {
      return send(req, res, urlPath, 405, { Allow: "POST, DELETE, OPTIONS", ...cors.headers }, "Method not allowed");
    }
    let message;
    try {
      message = JSON.parse(await readBody(req));
    } catch (error) {
      return send(req, res, urlPath, error.status || 400, { "Content-Type": "application/json", ...cors.headers },
        JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }));
    }
    const result = await mcp.handle(message, {
      fromBrowser: !!origin, origin, sessionId: req.headers["mcp-session-id"] || null, request: req,
    });
    const extra = { mcp: message && message.method, tool: message && message.params && message.params.name };
    const headers = { ...cors.headers, ...result.headers };
    if (result.body == null) return send(req, res, urlPath, result.status, headers, null, extra);
    headers["Content-Type"] = "application/json";
    return send(req, res, urlPath, result.status, headers, JSON.stringify(result.body), extra);
  }

  // Front mode: this server owns the published agent bundle, the runtime and the
  // assistant page; every other request goes to the service's own server on upstreamPort.
  const upstreamPort = options.upstreamPort ? Number(options.upstreamPort) : null;

  async function frontOwns(urlPath) {
    if (urlPath.startsWith("/runtime/") || urlPath.startsWith("/neighbor-site/") || urlPath === "/assistant.html") return true;
    // The action bridge page the spec build writes (bridge/action-bridge.html and its manifest).
    if (urlPath.startsWith("/bridge/") && existsSync(path.join(publicDir, urlPath.slice(1)))) return true;
    if ((await publicPaths()).has(urlPath)) return true;
    if ((await actionModulePaths()).has(urlPath)) return true;
    return /^\/[A-Za-z0-9_]+\.hocon$/.test(urlPath) && existsSync(path.join(publicDir, urlPath.slice(1)));
  }

  function proxy(req, res, urlPath, { fallbackFile = null } = {}) {
    return new Promise((resolve) => {
      // A request from this origin's own page is same-origin: a browser needs no CORS grant
      // for it, so the Origin header is dropped before the service sees it. Services then
      // allow their own page's assistant without listing their own origin (contract §2
      // lists only the asker origin).
      const headers = { ...req.headers };
      if (headers.origin === site.origin) delete headers.origin;
      const up = http.request({
        host: "127.0.0.1", port: upstreamPort, method: req.method, path: req.url, headers,
      }, (upRes) => {
        if (fallbackFile && upRes.statusCode === 404) {
          upRes.resume();
          readFile(fallbackFile).then((body) => {
            const headers = { "Content-Type": TYPES[".html"] };
            if (csp) headers["Content-Security-Policy"] = csp;
            send(req, res, urlPath, 200, headers, body, { via: "bundle-fallback" });
          }, () => send(req, res, urlPath, 404, {}, "Not found")).finally(resolve);
          return;
        }
        logRequest(req, urlPath, upRes.statusCode, { via: "service", mcp: urlPath === "/mcp" ? "proxied" : undefined });
        res.writeHead(upRes.statusCode, upRes.headers);
        upRes.pipe(res);
        upRes.on("end", resolve);
        upRes.on("error", resolve);
      });
      up.on("error", (error) => {
        if (!res.headersSent) send(req, res, urlPath, 502, { "Content-Type": "text/plain; charset=utf-8" }, `The service behind this origin is not answering (${error.code || error.message}).`);
        resolve();
      });
      req.pipe(up);
    });
  }

  async function handle(req, res) {
    const url = new URL(req.url, "http://placeholder");
    const urlPath = url.pathname;
    const host = String(req.headers.host || "");
    const lp = req.socket && req.socket.localPort;
    const loopbackHost = lp && [`127.0.0.1:${lp}`, `localhost:${lp}`, `[::1]:${lp}`].includes(host);
    if (!allowedHosts.has(host) && !loopbackHost) {
      return send(req, res, urlPath, 421, { "Content-Type": "text/plain; charset=utf-8" }, `Unexpected Host header: ${host}`);
    }
    if (upstreamPort) {
      if (urlPath === "/assistant.html" && (req.method === "GET" || req.method === "HEAD")) {
        const file = path.join(publicDir, "index.html");
        if (existsSync(file)) {
          const headers = { "Content-Type": TYPES[".html"] };
          if (csp) headers["Content-Security-Policy"] = csp;
          return send(req, res, urlPath, 200, headers, await readFile(file));
        }
      }
      if (!(await frontOwns(urlPath))) {
        const fallback = urlPath === "/" && (req.method === "GET" || req.method === "HEAD") ? path.join(publicDir, "index.html") : null;
        return proxy(req, res, urlPath, { fallbackFile: fallback && existsSync(fallback) ? fallback : null });
      }
    }
    const routeKey = `${req.method} ${urlPath}`;
    const route = routes[routeKey] || (req.method === "HEAD" ? routes[`GET ${urlPath}`] : null);
    if (route) {
      const fn = typeof route === "function" ? route : route.handler;
      const ctx = {
        site, send: (status, headers, body) => send(req, res, urlPath, status,
          { ...(route.public ? { "Access-Control-Allow-Origin": "*" } : {}), ...headers }, body),
        readBody: () => readBody(req), logLine,
      };
      return fn(req, res, ctx);
    }
    if (urlPath === "/mcp") return handleMcp(req, res, urlPath);
    if (req.method === "OPTIONS") {
      const pub = (await publicPaths()).has(urlPath);
      return send(req, res, urlPath, 204, pub ? {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
        "Access-Control-Max-Age": "600",
      } : {}, null);
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      return send(req, res, urlPath, 405, { Allow: "GET, HEAD" }, "Method not allowed");
    }
    const file = await findFile(urlPath);
    if (!file) return send(req, res, urlPath, 404, { "Content-Type": "text/plain; charset=utf-8" }, "Not found");
    const body = await readFile(file);
    const ext = path.extname(file).toLowerCase();
    const headers = { "Content-Type": TYPES[ext] || "application/octet-stream" };
    if ((await publicPaths()).has(urlPath)) headers["Access-Control-Allow-Origin"] = "*";
    if (urlPath === "/runtime/sandbox-worker.js") headers["Content-Security-Policy"] = WORKER_CSP;
    else if (ext === ".html" && csp) headers["Content-Security-Policy"] = csp;
    return send(req, res, urlPath, 200, headers, body);
  }

  return { handle, site, port, mcp, logLine, publicDir };
}
