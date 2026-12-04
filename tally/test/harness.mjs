// Starts a leader/helper pair on free ports with throwaway keys and a fake clock.
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { startTally } from "../lib/server.mjs";
import { loadCohort } from "../lib/tally.mjs";
import { publicKeyB64u } from "../lib/keys.mjs";
import { buildReports } from "../lib/report.mjs";
import { McpClient } from "../../runtime/mcp.js";

export const cohort = loadCohort();
export const ASKER = cohort.asker.origin;
const demo = JSON.parse(readFileSync(new URL("../../kit/contract/examples/valid/01_demo_notional_unit_shift.json", import.meta.url)));

export function makeQuery(over = {}) {
  return { ...demo, query_id: randomUUID(), ...over };
}

export async function startPair() {
  const keysDir = mkdtempSync(join(tmpdir(), "neighbor-tally-keys-"));
  const clock = { t: Date.parse(demo.issued_at) + 10_000 };
  const now = () => clock.t;
  const responderKeys = new Map(cohort.responders.map((r) => [r.id, generateKeyPairSync("ed25519").privateKey]));
  const resolveResponderKey = async (id) => responderKeys.has(id) ? publicKeyB64u(responderKeys.get(id)) : null;
  const b = startTally({ id: "tally-b", port: 0, keysDir, now, resolveResponderKey, tickMs: 0 });
  const bUrl = await b.ready;
  const a = startTally({ id: "tally-a", port: 0, keysDir, now, resolveResponderKey, peerUrl: bUrl, tickMs: 0 });
  const aUrl = await a.ready;
  const urls = { "tally-a": aUrl, "tally-b": bUrl };
  // The asker's view: the runtime's own MCP client, with the browser Origin header.
  // The browser sends its own origin; a query's asker is that origin.
  const clients = new Map();
  const asker = (tally, origin) => {
    const key = `${tally} ${origin}`;
    if (!clients.has(key)) clients.set(key, new McpClient({ url: `${urls[tally]}/mcp`, headers: { Origin: origin } }));
    return clients.get(key);
  };
  const call = async (client, name, args) => JSON.parse(await client.callTool(name, args));
  return {
    a, b, urls, clock, responderKeys, keysDir,
    askerCall: (tally, name, args, origin = args?.query?.asker || ASKER) => call(asker(tally, origin), name, args),
    // server-to-server submit (no Origin header), as a responder does it
    async submit(tally, report) {
      const resp = await fetch(`${urls[tally]}/mcp`, {
        method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "neighbor_submit_share", arguments: { report } } }),
      });
      const j = await resp.json();
      return j.result.structuredContent;
    },
    async answer(query, responder_id, bit) {
      const built = await buildReports({ query, responder_id, bit, privateKey: responderKeys.get(responder_id), now: clock.t });
      const [ackA, ackB] = [await this.submit("tally-a", built.reports[0]), await this.submit("tally-b", built.reports[1])];
      return { built, ackA, ackB };
    },
    async open(query) {
      return [await this.askerCall("tally-a", "neighbor_open_query", { query }), await this.askerCall("tally-b", "neighbor_open_query", { query })];
    },
    async results(query_id) {
      return [await this.askerCall("tally-a", "neighbor_get_result", { query_id }), await this.askerCall("tally-b", "neighbor_get_result", { query_id })];
    },
    async stop() { await a.close(); await b.close(); rmSync(keysDir, { recursive: true, force: true }); },
  };
}
