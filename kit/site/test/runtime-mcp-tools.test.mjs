// Tests for the neighbor runtime change in runtime/runner.js buildToolTable: MCP
// descriptor allow-lists and name_prefix, and fail-closed on a name collision.
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildToolTable } from "../../../runtime/runner.js";
import { AgentNetwork } from "../../../runtime/kernel.js";

function ctxFor(agentTools, serverTools) {
  const config = {
    llm_config: { model_name: "m" },
    tools: [{ name: "front", function: { description: "f" }, instructions: "x", tools: agentTools }],
  };
  const network = new AgentNetwork(config, "n");
  const consents = [];
  return {
    consents,
    ctx: {
      network,
      baseOrigin: "http://asker.neighbor.localhost:8700",
      displayOrigin: "asker.neighbor.localhost:8700",
      actions: null,
      trace: { note() {}, start() { return {}; }, end() {}, fail() {} },
      requestConsent: async (info) => { consents.push(info); return "allow"; },
      resolveMcp: async (ref) => ({ url: typeof ref === "string" ? ref : ref.url, listTools: async () => serverTools[typeof ref === "string" ? ref : ref.url] }),
    },
    spec: config.tools[0],
  };
}

const answer = [{ name: "neighbor_answer_query", description: "a", inputSchema: { type: "object" } }];

test("name_prefix keeps seven responders' neighbor_answer_query tools distinct", async () => {
  const refs = [];
  const served = {};
  for (let i = 1; i <= 7; i++) {
    const url = `http://r${i}.neighbor.localhost:871${i}/mcp`;
    refs.push({ url, tools: ["neighbor_answer_query"], name_prefix: `r${i}` });
    served[url] = answer;
  }
  const { ctx, spec, consents } = ctxFor(refs, served);
  const { toolByName, toolSchemas } = await buildToolTable(ctx, spec, [], {});
  const names = toolSchemas.map((s) => s.function.name).filter((n) => n.startsWith("mcp_"));
  assert.deepEqual(names, [1, 2, 3, 4, 5, 6, 7].map((i) => `mcp_r${i}_neighbor_answer_query`));
  assert.equal(toolByName.get("mcp_r3_neighbor_answer_query").mcpName, "neighbor_answer_query");
  assert.equal(consents.filter((c) => c.phase === "discover").length, 7, "one discovery card per third-party origin");
});

test("the descriptor's tools list restricts what the model sees", async () => {
  const url = "http://vendor.neighbor.localhost:8720/mcp";
  const { ctx, spec } = ctxFor([{ url, tools: ["vendor_status"] }], {
    [url]: [{ name: "vendor_status", inputSchema: {} }, { name: "file_joint_incident", inputSchema: {} }],
  });
  const { toolSchemas } = await buildToolTable(ctx, spec, [], {});
  const names = toolSchemas.map((s) => s.function.name).filter((n) => n.startsWith("mcp_"));
  assert.deepEqual(names, ["mcp_vendor_status"]);
});

test("a colliding MCP tool name fails closed instead of replacing the first tool", async () => {
  const a = "http://r1.neighbor.localhost:8711/mcp";
  const b = "http://r2.neighbor.localhost:8712/mcp";
  const { ctx, spec } = ctxFor([a, b], { [a]: answer, [b]: answer });
  await assert.rejects(() => buildToolTable(ctx, spec, [], {}), /name_prefix/);
});

test("an unreachable MCP server is skipped and reported, the others stay available", async () => {
  const a = "http://r1.neighbor.localhost:8711/mcp";
  const b = "http://r2.neighbor.localhost:8712/mcp";
  const { ctx, spec } = ctxFor([{ url: a, name_prefix: "r1" }, { url: b, name_prefix: "r2" }], { [b]: answer });
  const notes = [];
  ctx.trace.note = (kind, fields) => notes.push({ kind, ...fields });
  const inner = ctx.resolveMcp;
  ctx.resolveMcp = async (ref) => {
    if (ref.url === a) return { url: a, listTools: async () => { throw new Error("Failed to fetch"); } };
    return inner(ref);
  };
  const { toolSchemas, unavailable } = await buildToolTable(ctx, spec, [], {});
  assert.deepEqual(toolSchemas.map((s) => s.function.name), ["mcp_r2_neighbor_answer_query"]);
  assert.equal(unavailable.length, 1);
  assert.match(unavailable[0], /r1\.neighbor\.localhost:8711 \(r1\): Failed to fetch/);
  assert.equal(notes.filter((n) => n.kind === "mcp_unavailable").length, 1);
});
