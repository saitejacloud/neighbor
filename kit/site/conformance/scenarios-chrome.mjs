// Scenarios that exist only because a real browser is involved: CORS on public files and
// on MCP endpoints, Mcp-Session-Id exposure, and a page on another origin being refused.
import { listSites, loadCohort } from "../cohort.mjs";
import { ensureServed, openPage } from "./chrome.mjs";
import { makeQuery } from "../../test-kit/lib/common.mjs";

const cohort = loadCohort();
const sites = listSites(cohort);
const ASKER = cohort.asker.origin;
const INTRUDER = "http://intruder.neighbor.localhost:8798";

function check(lines, ok, text) { lines.push(`${ok ? "PASS" : "FAIL"}  ${text}`); return ok; }

const PROBE = (url) => `(async () => {
  const out = { url: ${JSON.stringify(url)} };
  try {
    const init = await fetch(${JSON.stringify(url + "/mcp")}, { method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "neighbor-chrome-check", version: "0" } } }) });
    out.status = init.status;
    out.sessionId = init.headers.get("mcp-session-id");
    if (init.ok && out.sessionId) {
      await fetch(${JSON.stringify(url + "/mcp")}, { method: "POST", headers: { "content-type": "application/json", "mcp-session-id": out.sessionId, "mcp-protocol-version": "2025-06-18" }, body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) });
      const l = await fetch(${JSON.stringify(url + "/mcp")}, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-session-id": out.sessionId, "mcp-protocol-version": "2025-06-18" }, body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }) });
      const j = await l.json();
      out.tools = (j.result?.tools || []).map((t) => t.name);
    }
  } catch (e) { out.error = String(e && e.message || e); }
  return out;
})()`;

const CALL = (url, name, args) => `(async () => {
  const H = { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" };
  try {
    const init = await fetch(${JSON.stringify(url + "/mcp")}, { method: "POST", headers: H, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "neighbor-chrome-check", version: "0" } } }) });
    const sid = init.headers.get("mcp-session-id");
    await fetch(${JSON.stringify(url + "/mcp")}, { method: "POST", headers: { ...H, "mcp-session-id": sid }, body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) });
    const r = await fetch(${JSON.stringify(url + "/mcp")}, { method: "POST", headers: { ...H, "mcp-session-id": sid }, body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: ${JSON.stringify(name)}, arguments: ${JSON.stringify(args)} } }) });
    const j = await r.json();
    const res = j.result || {};
    return res.structuredContent || (res.content && res.content[0] && JSON.parse(res.content[0].text)) || j;
  } catch (e) { return { fetchError: String(e && e.message || e) }; }
})()`;

const PUBLIC = (base) => `(async () => {
  const out = {};
  try {
    const m = await (await fetch(${JSON.stringify("__B__")} + "/agent-manifest.json")).json();
    out.network = m.networks[0].name;
    out.hocon = m.networks[0].hocon;
    const n = await fetch(${JSON.stringify("__B__")} + "/" + out.network + ".network.json");
    out.networkStatus = n.status; const nj = await n.json(); out.agents = (nj.tools || []).length;
    const l = await fetch(${JSON.stringify("__B__")} + "/links.json"); out.linksStatus = l.status; await l.json();
  } catch (e) { out.error = String(e && e.message || e); }
  return out;
})()`.replace(/__B__/g, base);

export async function scenarioChromePublicCors(chrome) {
  const lines = [];
  let pass = true;
  lines.push("Spec §3.3 / §6 bullets 1 and 3 as a browser sees them: the public agent files are readable cross-origin, and each MCP endpoint answers the asker origin, exposes Mcp-Session-Id, and refuses a page from another origin.", "");
  const asker = await openPage(chrome, `${ASKER}/assistant.html`);
  lines.push("== A. From a page on the asker origin (real fetch, real CORS): public files of every origin");
  for (const s of sites) {
    const base = s.id === "asker" ? ASKER : s.origin;
    const r = JSON.parse(JSON.stringify(await asker.evaluate(PUBLIC(base))));
    lines.push(`  ${s.id.padEnd(7)} ${base}  -> ${r.error ? "ERROR " + r.error : `network ${r.network} (${r.agents} agents), network.json ${r.networkStatus}, links.json ${r.linksStatus}`}`);
    pass = check(lines, !r.error && r.networkStatus === 200 && r.linksStatus === 200 && r.agents >= 2, `${s.id}: manifest, network and links.json readable from another origin; two or more agents`) && pass;
  }
  const own = await openPage(chrome, `${ASKER}/`);
  await new Promise((r) => setTimeout(r, 800));
  const hasLink = await own.evaluate(`!!document.querySelector('a[href="/assistant.html"]')`);
  lines.push("", `Asker's own page (${ASKER}/, stream S5's UI) links to the spec-runtime assistant: ${hasLink ? 'yes, <a href="/assistant.html">' : "NO LINK"}`);
  pass = check(lines, hasLink, "the asker's own UI links to /assistant.html (the spec-runtime path)") && pass;
  await own.close();

  lines.push("", "== B. From the asker origin: MCP initialize on every MCP origin (Mcp-Session-Id must be readable by the page)");
  const mcpSites = sites.filter((x) => x.id !== "asker");
  const okTools = {};
  for (const s of mcpSites) {
    const r = await asker.evaluate(PROBE(s.origin));
    okTools[s.id] = r;
    lines.push(`  ${s.id.padEnd(7)} status=${r.status} Mcp-Session-Id readable=${!!r.sessionId} tools=[${(r.tools || []).join(", ")}]${r.error ? " ERROR " + r.error : ""}`);
    pass = check(lines, !r.error && r.status === 200 && !!r.sessionId && (r.tools || []).length > 0, `${s.id}: initialize ok, Mcp-Session-Id exposed to the page, tools/list returned tools`) && pass;
  }
  pass = check(lines, !(Object.values(okTools).flatMap((r) => r.tools || [])).includes("neighbor_submit_share"), "neighbor_submit_share is not listed to a browser on any origin (server-to-server only)") && pass;
  const askerErrors = asker.console.filter((l) => /Content Security Policy|EXCEPTION|CORS/i.test(l));
  pass = check(lines, askerErrors.length === 0, `no CSP violations, CORS console errors or exceptions in the asker page (${askerErrors.length})`) && pass;
  await asker.close();

  lines.push("", `== C. From a page on an origin no one allowed (${INTRUDER}): the same MCP calls`);
  const extra = await ensureServed(INTRUDER);
  const intr = await openPage(chrome, `${INTRUDER}/`);
  const responderSites = mcpSites.filter((x) => x.role === "responder");
  let blocked = 0;
  for (const s of mcpSites) {
    const r = await intr.evaluate(PROBE(s.origin));
    const refused = !!r.error && !r.sessionId;
    if (s.role === "responder" && refused) blocked += 1;
    lines.push(`  ${s.id.padEnd(7)} -> ${r.error ? "refused by the browser (" + r.error + ")" : `status ${r.status}, session readable=${!!r.sessionId}`}`);
  }
  pass = check(lines, blocked === responderSites.length, `Chrome blocked all ${responderSites.length} responder MCP endpoints for the unlisted origin (CORS preflight refused; no data readable)`) && pass;
  lines.push("", "Tallies and the vendor answer any origin at the CORS layer by design (contract §2: tallies serve any asker site, the vendor's read tools are public). Their writes are guarded by the application checks below, which run from the same unlisted page:");
  const q = makeQuery({ asker: ASKER });
  const tallyRes = await intr.evaluate(CALL(cohort.tallies[0].origin, "neighbor_open_query", { query: q }));
  lines.push(`  tally-a neighbor_open_query(query.asker=${ASKER}) from ${INTRUDER} -> ${JSON.stringify(tallyRes)}`);
  pass = check(lines, tallyRes.ok === false && tallyRes.code === "ASKER_ORIGIN_MISMATCH", "tally refuses to open a query in another site's name (ASKER_ORIGIN_MISMATCH)") && pass;
  const vendorRes = await intr.evaluate(CALL(cohort.vendor.origin, "file_joint_incident", { idempotency_key: "3f2b8c1e-9d4a-4e6b-8a57-1c2d3e4f5a6b", query: q, evidence: { tally_results: [] }, likely_cause_version: "2.3.0", contact_origin: ASKER }));
  lines.push(`  vendor file_joint_incident from ${INTRUDER} -> ${JSON.stringify(vendorRes)}`);
  pass = check(lines, vendorRes.ok === false && vendorRes.code === "ORIGIN_NOT_ALLOWED", "vendor refuses the irreversible write from an unlisted origin (ORIGIN_NOT_ALLOWED)") && pass;
  const pub = JSON.parse(JSON.stringify(await intr.evaluate(PUBLIC(cohort.vendor.origin))));
  lines.push(`  (public files stay readable to anyone by design: vendor manifest from the intruder page -> ${pub.error ? "ERROR " + pub.error : "network " + pub.network})`);
  pass = check(lines, !pub.error, "public files are readable cross-origin by design (spec 3.3: Access-Control-Allow-Origin *)") && pass;
  await intr.close();
  if (extra) await extra.close();
  return { id: "C1", slug: "public-files-and-mcp-cors", title: "Real Chrome: public files, MCP CORS, Mcp-Session-Id exposure, unlisted origin refused", spec: "§3.3; §6 bullets 1, 3, 7 (denied origin)", pass, lines };
}
