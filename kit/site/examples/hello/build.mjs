// Build (or --check) the hello site's published bundle into ./public.
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import * as cohortKit from "../../cohort.mjs";
import * as rules from "../../rules.mjs";
import { renderSite, runBuild, templateStrings } from "../../generate.mjs";
import helloSite, { HELLO_SITE } from "./site.def.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
export const HELLO_PUBLIC = path.join(here, "public");

export async function buildHello({ check = false } = {}) {
  const kit = { ...cohortKit, rules, templateStrings: await templateStrings() };
  const def = { id: HELLO_SITE.id, role: HELLO_SITE.role, origin: HELLO_SITE.origin, ...helloSite({ site: HELLO_SITE, kit }) };
  const { files } = renderSite(def, HELLO_PUBLIC);
  const problems = [];
  for (const [f, text] of files) {
    if (check) {
      if (!existsSync(f) || readFileSync(f, "utf8") !== text) problems.push(`${path.basename(f)} is missing or out of date`);
    } else {
      mkdirSync(path.dirname(f), { recursive: true });
      writeFileSync(f, text);
    }
  }
  return { problems, build: runBuild(HELLO_PUBLIC, def.network, { check }) };
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const r = await buildHello({ check: process.argv.includes("--check") });
  for (const p of r.problems) console.log(`ERROR: ${p}`);
  process.stdout.write(r.build.stdout);
  process.stderr.write(r.build.stderr);
  process.exitCode = r.build.status === 0 && !r.problems.length ? 0 : 1;
}
