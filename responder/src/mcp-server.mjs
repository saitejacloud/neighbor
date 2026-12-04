// The responder's Node server: the shared fetch handler (app.mjs) on 127.0.0.1, with the
// DNS-rebinding Host guard and an optional static site directory.
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize, sep } from "node:path";
import { loadQuerySchema } from "./config.mjs";
import { createResponderApp, createMcpHandler as createHandler, toolList as tools } from "./app.mjs";
import { createNodeServer } from "../../kit/server/node-adapter.mjs";

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".txt": "text/plain; charset=utf-8" };

export const toolList = (schema = loadQuerySchema()) => tools(schema);
export const createMcpHandler = (responder, schema = loadQuerySchema()) => createHandler(responder, schema);

/** Static files from `siteDir` (null when absent), with a path-traversal guard. */
function siteAssets(siteDir) {
  const base = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
  return async (request, pathname) => {
    const rel = normalize(decodeURIComponent(pathname)).replace(/^([/\\])+/, "");
    let file = join(siteDir, rel);
    if (file !== siteDir && !file.startsWith(siteDir + sep)) return new Response(JSON.stringify({ ok: false, reason: "Forbidden.", code: "FORBIDDEN" }), { status: 403, headers: { ...base, "Content-Type": "application/json" } });
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
    if (existsSync(file) && statSync(file).isFile()) {
      return new Response(request.method === "HEAD" ? null : readFileSync(file), { status: 200, headers: { ...base, "Content-Type": MIME[extname(file)] || "application/octet-stream" } });
    }
    return null;
  };
}

export function startResponderServer(responder, { host = "127.0.0.1", port = responder.config.port, siteDir, allowedOrigins = [], extraHosts = [] } = {}) {
  const cfg = responder.config;
  const app = createResponderApp({
    responder, querySchema: loadQuerySchema(), allowedOrigins,
    allowedHosts: new Set([`${cfg.id}.neighbor.localhost`, "127.0.0.1", "localhost", "[::1]", ...extraHosts]),
    assets: siteDir ? siteAssets(siteDir) : null,
  });
  const server = createNodeServer(app);
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => resolve({ server, port: server.address().port, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) }));
  });
}
