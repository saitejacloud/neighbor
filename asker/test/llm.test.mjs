import { test } from "node:test";
import assert from "node:assert/strict";
import { llmConfigFromEnv, proposeWithLlm } from "../llm-proposer.mjs";
import { createAskerServer } from "../server.mjs";
import { testCohort } from "./helpers.mjs";

const fakeModel = (content, status = 200) => async (url, init) => {
  fakeModel.last = { url, init };
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status });
};

test("LLM path is off without a key in env", () => {
  assert.equal(llmConfigFromEnv({}), null);
});

test("model output is accepted only as enum values", async () => {
  const cfg = llmConfigFromEnv({ NEIGHBOR_LLM_API_KEY: "test-not-a-key", NEIGHBOR_LLM_BASE_URL: "http://model.invalid/v1" });
  assert.deepEqual(await proposeWithLlm("notionals 1000x", cfg, fakeModel('{"field":"notional","deviation":"unit_shift","baseline_hours":72}')),
    { ok: true, proposal: { field: "notional", deviation: "unit_shift", baseline_hours: 72 }, model: cfg.model });
  assert.equal((await proposeWithLlm("x", cfg, fakeModel('{"field":"notional; DROP","deviation":"unit_shift"}'))).ok, false);
  assert.equal((await proposeWithLlm("x", cfg, fakeModel("Sure! The field is notional."))).ok, false);
  assert.equal((await proposeWithLlm("x", cfg, fakeModel("", 401))).ok, false);
});

test("/config.json never exposes the key; /api/propose is 404 without a key", async () => {
  const cohort = testCohort(21700);
  for (const env of [{}, { NEIGHBOR_LLM_API_KEY: "sk-test-secret-value", NEIGHBOR_NOW: "2026-12-15T09:15:00Z" }]) {
    const srv = createAskerServer({ cohort, env, fetchImpl: fakeModel('{"field":"rate","deviation":"precision_loss","baseline_hours":24}') });
    await new Promise((r) => srv.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${srv.address().port}`;
    try {
      const cfgText = await (await fetch(base + "/config.json")).text();
      assert.ok(!cfgText.includes("sk-test"));
      const p = await fetch(base + "/api/propose", { method: "POST", body: JSON.stringify({ text: "rates lost decimals" }) });
      if (!env.NEIGHBOR_LLM_API_KEY) { assert.equal(p.status, 404); assert.equal(JSON.parse(cfgText).llm, null); }
      else {
        assert.equal(JSON.parse(cfgText).scenario_now, "2026-12-15T09:15:00Z");
        const out = await p.json();
        assert.deepEqual(out.proposal, { field: "rate", deviation: "precision_loss", baseline_hours: 24 });
        assert.ok(!JSON.stringify(out).includes("sk-test"));
      }
      const page = await fetch(base + "/");
      assert.match(page.headers.get("content-security-policy"), /script-src 'self'/);
    } finally { srv.close(); }
  }
});
