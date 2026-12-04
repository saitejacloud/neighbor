// Test-only stand-in for a tally Worker, reached only through service bindings:
//  - GET /.well-known/common-cause.json with a public key the test chose (vendor key fetch);
//  - POST /mcp with cc_submit_share, acknowledging each well-formed report once, so a
//    responder Worker's share delivery over TALLY_A / TALLY_B can be exercised alone.
const seen = new Map(); // report_id -> query_id (this isolate only)

const rpc = (id, result, headers = {}) => Response.json({ jsonrpc: "2.0", id, result }, { headers });

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === "/.well-known/common-cause.json") {
      return Response.json({ schema: "common-cause-wellknown/0.1", id: env.TALLY_ID, role: "tally", signing_key: env.SIGNING_KEY });
    }
    if (pathname === "/mcp" && request.method === "POST") {
      if (request.headers.get("origin")) return new Response("server-to-server only", { status: 403 });
      const msg = await request.json();
      if (msg.id === undefined) return new Response(null, { status: 202 });
      if (msg.method === "initialize") return rpc(msg.id, { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: `stub-${env.TALLY_ID}`, version: "0" } }, { "Mcp-Session-Id": crypto.randomUUID() });
      if (msg.method === "tools/call" && msg.params?.name === "cc_submit_share") {
        const r = msg.params.arguments?.report || {};
        const ok = r.schema === "common-cause-report/0.1" && typeof r.query_id === "string" && typeof r.report_id === "string" && /^r[1-7]$/.test(r.responder_id || "");
        const out = ok ? { ok: true, tally: env.TALLY_ID, report_id: r.report_id, ack_sig: `stub-${env.TALLY_ID}`, duplicate: seen.has(r.report_id) } : { ok: false, code: "MALFORMED" };
        if (ok) seen.set(r.report_id, r.query_id);
        return rpc(msg.id, { content: [{ type: "text", text: JSON.stringify(out) }], structuredContent: out });
      }
      return Response.json({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "Method not found" } });
    }
    return new Response("Not found", { status: 404 });
  },
};
