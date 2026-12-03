import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const contractDir = join(here, "../../kit/contract");
export const realCohort = JSON.parse(readFileSync(join(contractDir, "cohort.json"), "utf8"));

/** Same cohort, but on 127.0.0.1 and shifted ports so tests never touch the demo ports. */
export function testCohort(base) {
  const c = structuredClone(realCohort);
  const move = (x) => { x.port = x.port - 8700 + base; x.origin = `http://127.0.0.1:${x.port}`; };
  move(c.asker); move(c.vendor); c.tallies.forEach(move); c.responders.forEach(move);
  return c;
}
