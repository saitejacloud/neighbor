// Compile query.schema.json into a standalone ES module at build time (Ajv standalone).
// Workers forbid code generation from strings, which Ajv's run-time compile() needs; the
// generated module is plain JS with the same checks. Node only (build step).
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));

/**
 * Source of a pure ES module whose default export validates a query (same options as the
 * services). Ajv's standalone output still calls require() for its small runtime helpers;
 * those calls become imports of the resolved helper files, so the module loads in Node from
 * any folder and bundles for Workers.
 */
export function queryValidatorSource({ allErrors = false } = {}) {
  const Ajv2020 = require("ajv/dist/2020.js").default;
  const standaloneCode = require("ajv/dist/standalone").default;
  // allErrors: the vendor uses false; the responder and tallies use true (their messages quote errors[0]).
  const ajv = new Ajv2020({ allErrors, strict: true, code: { source: true, esm: true } });
  const schema = JSON.parse(readFileSync(path.join(HERE, "query.schema.json"), "utf8"));
  const imports = [];
  const code = standaloneCode(ajv, ajv.compile(schema)).replace(/require\("([^"]+)"\)/g, (_, spec) => {
    const name = `__ajvRuntime${imports.length}`;
    imports.push(`import ${name} from ${JSON.stringify(require.resolve(spec).split(path.sep).join("/"))};`);
    return name;
  });
  if (/\brequire\(/.test(code)) throw new Error("standalone validator still calls require()");
  return `${imports.join("\n")}\n${code.replace(/^"use strict";/, "")}`;
}
