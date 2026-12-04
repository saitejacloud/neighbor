// Node defaults for a responder: monitors and keys from files, the answer log in a file
// under the state dir, the query validator compiled by Ajv at run time.
import { join } from "node:path";
import Ajv2020 from "ajv/dist/2020.js";
import { loadMonitors, loadQuerySchema } from "./config.mjs";
import { loadOrCreateKeys } from "./keys.mjs";
import { createResponder } from "./responder.mjs";
import { AnswerStore } from "./store.mjs";
import { fileBackend } from "../../kit/server/storage-file.mjs";
import { memoryBackend } from "../../kit/server/storage.mjs";

/** Ajv 2020 compile of the query schema (Workers use the build-time standalone version). */
export const compileQueryValidator = () => new Ajv2020({ strict: true, allErrors: true }).compile(loadQuerySchema());

/** createResponder with the Node defaults; any dependency can still be passed in. */
export function createNodeResponder(config, opts = {}) {
  const now = opts.now ?? config.now ?? (() => new Date());
  return createResponder(config, {
    monitors: loadMonitors(config.monitorsFile),
    keys: loadOrCreateKeys(config.keysDir, config.id),
    validateQuery: compileQueryValidator(),
    store: new AnswerStore(config.stateDir ? fileBackend(join(config.stateDir, `answers-${config.id}.json`)) : memoryBackend(), { now: () => now().getTime() }),
    ...opts,
    now,
  });
}
