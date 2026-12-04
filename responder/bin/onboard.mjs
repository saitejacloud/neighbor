#!/usr/bin/env node
// Map your own monitors to the neighbor query schema, then confirm.
//   node bin/onboard.mjs propose monitors-in.json [--llm] > proposal.json
//        monitors-in.json: {"monitors":[{"name":"...","description":"...","alerts":["2026-12-15T02:10:00Z"]}]}
//   (edit proposal.json: fix anything marked needs_review, set "confirmed": true)
//   node bin/onboard.mjs build <responder-id> proposal.json monitors-in.json > data/<id>/monitors.json
// --llm uses NEIGHBOR_LLM_URL / NEIGHBOR_LLM_KEY / NEIGHBOR_LLM_MODEL (OpenAI-compatible) for undecided monitors only.
import { readFileSync } from "node:fs";
import { llmFromEnv, proposeMapping, toMonitorsDoc } from "../src/onboarding.mjs";

const [cmd, ...rest] = process.argv.slice(2).filter((a) => a !== "--llm");
const useLlm = process.argv.includes("--llm");
const read = (f) => JSON.parse(readFileSync(f, "utf8"));
try {
  if (cmd === "propose" && rest[0]) {
    const llm = useLlm ? llmFromEnv() : null;
    if (useLlm && !llm) throw new Error("--llm needs NEIGHBOR_LLM_URL, NEIGHBOR_LLM_KEY and NEIGHBOR_LLM_MODEL in the environment");
    const proposal = await proposeMapping(read(rest[0]).monitors, { llm });
    process.stdout.write(JSON.stringify(proposal, null, 2) + "\n");
  } else if (cmd === "build" && rest.length === 3) {
    const alerts = Object.fromEntries(read(rest[2]).monitors.map((m) => [m.name, m.alerts ?? []]));
    process.stdout.write(JSON.stringify(toMonitorsDoc(rest[0], read(rest[1]), alerts), null, 2) + "\n");
  } else {
    console.error("usage: onboard.mjs propose <monitors-in.json> [--llm]  |  onboard.mjs build <id> <proposal.json> <monitors-in.json>");
    process.exit(2);
  }
} catch (e) {
  console.error(`error: ${e.message}`);
  process.exit(1);
}
