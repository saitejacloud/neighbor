// The vendor's HTTP surface as one fetch handler (Request -> Response), shared by the Node
// server (http.mjs) and the Cloudflare Worker (hosting/workers/vendor.mjs):
// JSON read endpoints, POST /mcp, the well-known file, test-only fault control, and static
// files through an injected `assets` function.
import { handleMessage } from "./mcp.mjs";
import { records, FEED_ID } from "./feed.mjs";
import { ENTRIES } from "./changelog.mjs";
import { DropConnection, readText, send, sleep } from "../../kit/server/http.mjs";
import { mcpCorsHeaders } from "../../kit/server/cors.mjs";

const MAX_BODY = 256 * 1024;

/** Paths this handler answers itself; everything else is a static file. */
export const DYNAMIC_PATHS = ["/mcp", "/status.json", "/changelog.json", "/incidents.json", `/feed/${FEED_ID}.json`, "/.well-known/common-cause.json", "/_test/fault"];

/**
 * @param {object} o
 * @param {import("./vendor.mjs").Vendor} o.vendor
 * @param {string} o.origin  this site's browser origin (for the well-known file)
 * @param {(request: Request, pathname: string) => Promise<Response>} o.assets  static files
 * @param {string[]} [o.extraOrigins] more origins allowed to file incidents (hosted equivalents)
 * @param {import("./fault.mjs").FaultMode|null} [o.fault] present only in test mode
 */
export function createVendorApp({ vendor, origin, assets, extraOrigins = [], fault = null }) {
  const allowedOrigins = new Set([vendor.cohort.askerOrigin, ...extraOrigins]);
  // Read-only public tools and pages: any origin. The write tool re-checks the Origin itself.
  const cors = (request) => mcpCorsHeaders(request.headers.get("origin"), { allowedOrigins, anyOrigin: true });

  async function handleMcp(request) {
    const headers = cors(request);
    let msg;
    try { msg = JSON.parse(await readText(request, MAX_BODY)); } catch (e) {
      return send(e.status || 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, headers);
    }
    if (Array.isArray(msg)) return send(400, { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Batches are not supported" } }, headers);
    const ctx = { browserOrigin: request.headers.get("origin") || null, extraOrigins };
    const out = await handleMessage(msg, vendor, ctx);
    if (out.fault?.kind === "fail_before" || out.fault?.kind === "lose_response") return new DropConnection();
    if (out.fault?.kind === "delay") await sleep(out.fault.delay_ms);
    if (out.response === null) return send(202, "", { ...headers, ...(out.headers || {}) });
    return send(200, out.response, { ...headers, ...(out.headers || {}) });
  }

  async function handleFaultControl(request) {
    // Never reachable from a browser: JSON content type forces a preflight, which gets no CORS headers.
    if (request.headers.get("origin")) return send(403, { ok: false, reason: "not from a browser" });
    if (request.method === "GET") return send(200, { ok: true, fault: fault.describe() });
    if (request.method === "DELETE") return send(200, { ok: true, fault: fault.clear() });
    if (request.method !== "POST" || !/^application\/json/i.test(request.headers.get("content-type") || "")) return send(415, { ok: false, reason: "POST application/json" });
    try { return send(200, { ok: true, fault: fault.set(JSON.parse(await readText(request, MAX_BODY))) }); } catch (e) { return send(400, { ok: false, reason: String(e.message).slice(0, 200) }); }
  }

  return async function handle(request) {
    try {
      const url = new URL(request.url);
      const p = url.pathname;
      if (request.method === "OPTIONS") return send(204, "", p === "/_test/fault" ? {} : cors(request));
      if (p === "/mcp") {
        if (request.method === "POST") return await handleMcp(request);
        return send(405, { ok: false, reason: "POST /mcp" }, { ...cors(request), Allow: "POST, OPTIONS" });
      }
      if (p === "/_test/fault" && fault) return await handleFaultControl(request);
      if (request.method !== "GET" && request.method !== "HEAD") return send(405, "Method not allowed", { Allow: "GET, HEAD, POST, OPTIONS" });
      const pub = cors(request);
      if (p === "/status.json") return send(200, vendor.status({ feed_id: FEED_ID }), pub);
      if (p === "/changelog.json") {
        return send(200, { ok: true, feed_id: FEED_ID, entries: [...ENTRIES].sort((a, b) => b.released_at.localeCompare(a.released_at)) }, pub);
      }
      if (p === "/incidents.json") return send(200, { ok: true, incidents: vendor.publicIncidents({ query_id: url.searchParams.get("query_id") || undefined }), test_mode: Boolean(fault) }, pub);
      if (p === `/feed/${FEED_ID}.json`) {
        const out = records({ from: url.searchParams.get("from"), to: url.searchParams.get("to"), pair: url.searchParams.get("pair") || undefined });
        return out.error ? send(400, { ok: false, reason: out.error, code: out.code }, pub) : send(200, { ok: true, feed_id: FEED_ID, records: out.records }, pub);
      }
      if (p === "/.well-known/common-cause.json") {
        return send(200, { schema: "common-cause-wellknown/0.1", id: "vendor", role: "vendor", origin, signing_key: vendor.signer.publicKeyB64u }, { ...pub, "Access-Control-Allow-Origin": "*" });
      }
      return await assets(request, p);
    } catch (e) {
      if (e instanceof DropConnection) throw e;
      return send(e.status || 500, { ok: false, reason: "server error" });
    }
  };
}
