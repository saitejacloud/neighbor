import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const contractDir = join(here, "../../kit/contract");
export const realCohort = JSON.parse(readFileSync(join(contractDir, "cohort.json"), "utf8"));

/** Same cohort, but on 127.0.0.1 and shifted ports so tests never touch the demo ports.
 *  base = 0: every port 0 (free ports chosen by startStubs, which rewrites the origins). */
export function testCohort(base) {
  if (base === 0) {
    const c = structuredClone(realCohort);
    for (const x of [c.asker, c.vendor, ...c.tallies, ...c.responders]) { x.port = 0; x.origin = "http://127.0.0.1:0"; }
    c.asker.origin = "http://127.0.0.1:10"; // never listened on in Node tests; only used as the query's asker value
    return c;
  }
  const c = structuredClone(realCohort);
  const move = (x) => { x.port = x.port - 8700 + base; x.origin = `http://127.0.0.1:${x.port}`; };
  move(c.asker); move(c.vendor); c.tallies.forEach(move); c.responders.forEach(move);
  return c;
}
