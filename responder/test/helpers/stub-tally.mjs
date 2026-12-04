// A stand-in for S3's tallies: implements the contract's neighbor_submit_share over MCP HTTP,
// plus a helper that runs the real Prio3Count preparation over what it received, so tests
// prove the shares a responder sends are valid and add up to the right count.
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { Prio3Count } from "@divviup/prio3";
import { verifyObject, fromB64u } from "../../src/canonical.mjs";
import { decodeShareJson } from "../../src/share-json.mjs";

export async function startStubTally(name, { responderKeys = {}, failWith } = {}) {
  const reports = []; // accepted
  const seen = new Set();
  const calls = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const msg = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    const reply = (result, headers = {}) => {
      res.writeHead(200, { "content-type": "application/json", ...headers });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result }));
    };
    if (msg.method === "initialize") return reply({ protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name, version: "stub" } }, { "mcp-session-id": randomUUID() });
    if (msg.id === undefined) { res.writeHead(202); return res.end(); }
    if (msg.method === "tools/call" && msg.params.name === "neighbor_submit_share") {
      const report = msg.params.arguments.report;
      calls.push(report);
      if (typeof failWith === "function" ? failWith(report) : failWith) {
        res.writeHead(503); return res.end("down");
      }
      const out = (o) => reply({ content: [{ type: "text", text: JSON.stringify(o) }], structuredContent: o });
      const key = responderKeys[report.responder_id];
      if (key && !verifyObject(report, key)) return out({ ok: false, code: "BAD_SIGNATURE", reason: "bad signature" });
      const dup = `${report.query_id}/${report.responder_id}`;
      if (seen.has(dup)) return out({ ok: false, code: "DUPLICATE", reason: "duplicate" });
      seen.add(dup);
      reports.push(report);
      return out({ ok: true, tally: name, query_id: report.query_id, responder_id: report.responder_id, report_id: report.report_id, received_at: "2026-12-03T10:00:00Z", ack_sig: "stub-ack" });
    }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { name, reports, calls, url: `http://127.0.0.1:${server.address().port}/mcp`, close: () => new Promise((r) => server.close(r)) };
}

// Runs Prio3Count prep + aggregation as leader (tally a) and helper (tally b) would.
export async function tallyCount(tallyA, tallyB, queryId) {
  const vdaf = new Prio3Count({ shares: 2 });
  const verifyKey = Buffer.alloc(16, 7);
  const outA = []; const outB = [];
  let rejected = 0;
  for (const ra of tallyA.reports.filter((r) => r.query_id === queryId)) {
    const rb = tallyB.reports.find((r) => r.query_id === queryId && r.report_id === ra.report_id);
    if (!rb) continue;
    try {
      const nonce = fromB64u(ra.nonce);
      const pub = { jointRandParts: [] };
      const a = await vdaf.prepareInit(verifyKey, 0, null, nonce, pub, decodeShareJson(ra.input_share));
      const b = await vdaf.prepareInit(verifyKey, 1, null, nonce, pub, decodeShareJson(rb.input_share));
      const msg = await vdaf.unshardPreparationShares(null, [a.preparationShare, b.preparationShare]);
      const fa = vdaf.prepareNext(a.preparationState, msg);
      const fb = vdaf.prepareNext(b.preparationState, msg);
      outA.push(fa.outputShare); outB.push(fb.outputShare);
    } catch { rejected++; }
  }
  const aggA = vdaf.aggregate(null, outA);
  const aggB = vdaf.aggregate(null, outB);
  return { count: vdaf.unshard(null, [aggA, aggB], outA.length), submitted: outA.length, rejected };
}
