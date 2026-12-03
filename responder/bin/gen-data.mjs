#!/usr/bin/env node
// Regenerates responder/data/<id>/monitors.json deterministically (seed 20261215).
// Usage: node bin/gen-data.mjs [--check]   (--check fails if files on disk differ)
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { generateFeed } from "../src/feed.mjs";
import { runMonitors } from "../src/monitors.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const profiles = JSON.parse(readFileSync(join(root, "config", "responders.json"), "utf8")).profiles;
const check = process.argv.includes("--check");
const feeds = { latest: generateFeed({ pin: "latest" }), "2.2": generateFeed({ pin: "2.2" }) };
let bad = 0;
for (const [id, profile] of Object.entries(profiles)) {
  const text = JSON.stringify(runMonitors(id, profile, { feed: feeds[profile.endpoint_pin] }), null, 2) + "\n";
  const file = join(root, "data", id, "monitors.json");
  if (check) {
    if (!existsSync(file) || readFileSync(file, "utf8") !== text) { console.error(`differs: ${file}`); bad++; }
  } else {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    console.log(`wrote data/${id}/monitors.json`);
  }
}
process.exit(bad ? 1 : 0);
