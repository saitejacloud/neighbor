#!/usr/bin/env node
// Starts several responders in one process from kit/contract/cohort.json.
//   node bin/responders.mjs            # all of r1..r7
//   node bin/responders.mjs r3 r5      # only these
import { loadCohort } from "../src/config.mjs";
import { bootResponders } from "../src/boot.mjs";

const args = process.argv.slice(2);
await bootResponders(args.length ? args : loadCohort().responders.map((r) => r.id), { env: { ...process.env, NEIGHBOR_PORT: "" } });
