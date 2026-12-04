// The build-time (standalone) query validator used in Workers must agree with the run-time
// Ajv compile used in Node, on every example.
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { queryValidatorSource } from "../build-validator.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

for (const allErrors of [false, true]) test(`standalone validator matches the run-time Ajv validator on all examples (allErrors ${allErrors})`, async () => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), "neighbor-val-")), "validate.mjs");
  writeFileSync(file, queryValidatorSource({ allErrors }));
  // The generated module imports Ajv's small runtime helpers; resolve them from this repo.
  const standalone = (await import(pathToFileURL(file).href)).default;
  const Ajv2020 = require("ajv/dist/2020.js").default;
  const runtime = new Ajv2020({ allErrors, strict: true }).compile(JSON.parse(readFileSync(path.join(HERE, "..", "query.schema.json"), "utf8")));
  let n = 0;
  for (const kind of ["valid", "invalid"]) {
    const dir = path.join(HERE, "..", "examples", kind);
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".json"))) {
      const q = JSON.parse(readFileSync(path.join(dir, f), "utf8"));
      assert.equal(standalone(q), runtime(q), `${kind}/${f}`);
      assert.equal(standalone(q), kind === "valid", `${kind}/${f}`);
      assert.deepEqual(standalone.errors?.[0] ?? null, runtime.errors?.[0] ?? null, `${kind}/${f} first error`);
      n++;
    }
  }
  assert.ok(n >= 10);
});
