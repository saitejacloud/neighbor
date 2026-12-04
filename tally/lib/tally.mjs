// Node defaults for the tally state machine (core.mjs): the cohort and query schema read
// from kit/contract/, Ajv compiled at run time, state in one JSON file (NEIGHBOR_STATE_DIR).
// Workers use core.mjs directly with injected pieces (hosting/workers/tally.mjs).
import { mkdirSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import { Tally as CoreTally } from "./core.mjs";
import { fileBackend } from "../../kit/server/storage-file.mjs";
export { DEFAULT_WINDOW_MS, BUDGET_MS } from "./core.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const CONTRACT = join(here, "..", "..", "kit", "contract");
export const loadCohort = () => JSON.parse(readFileSync(join(CONTRACT, "cohort.json"), "utf8"));
let validator = null;
/** query.schema.json compiled once with Ajv (allErrors, strict), as the Node services always did. */
export function nodeQueryValidator() {
  validator ||= new Ajv2020({ strict: true, allErrors: true })
    .compile(JSON.parse(readFileSync(join(CONTRACT, "query.schema.json"), "utf8")));
  return validator;
}

/** A state file backend (atomic replace, mode 0600, folder 0700). */
export function tallyStateFile(file) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  return fileBackend(file);
}

/** core.mjs Tally with Node defaults: `stateFile`, `fetchImpl` and the bundled cohort/schema still accepted. */
export class Tally extends CoreTally {
  constructor({ cohort = loadCohort(), validateQuery = nodeQueryValidator(), stateFile = null, storage = null,
    fetchImpl = fetch, fetchFor = () => fetchImpl, ...rest }) {
    super({ cohort, validateQuery, storage: storage || (stateFile ? tallyStateFile(stateFile) : null), fetchFor, ...rest });
  }
}
