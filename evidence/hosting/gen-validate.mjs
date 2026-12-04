// Build-time compile of the query schema into plain JS (no `new Function` at run time).
// Workers forbids code generation from strings, which Ajv's normal compile() needs.
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../../", import.meta.url));
const require = createRequire(root + "package.json");
const Ajv2020 = require("ajv/dist/2020.js").default;
const standaloneCode = require("ajv/dist/standalone").default;
const schema = JSON.parse(readFileSync(root + "kit/contract/query.schema.json", "utf8"));
const ajv = new Ajv2020({ allErrors: false, strict: true, code: { source: true, esm: true } });
writeFileSync(new URL("./validate-query.gen.mjs", import.meta.url), standaloneCode(ajv, ajv.compile(schema)));
