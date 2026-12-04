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

test("standalone validator matches the run-time Ajv validator on all examples", async () => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), "cc-val-")), "validate.mjs");
  writeFileSync(file, queryValidatorSource());
  // The generated module imports Ajv's small runtime helpers; resolve them from this repo.
  const standalone = (await import(pathToFileURL(file).href)).default;
  const Ajv2020 = require("ajv/dist/2020.js").default;
  const runtime = new Ajv2020({ allErrors: false, strict: true }).compile(JSON.parse(readFileSync(path.join(HERE, "..", "query.schema.json"), "utf8")));
  let n = 0;
  for (const kind of ["valid", "invalid"]) {
    const dir = path.join(HERE, "..", "examples", kind);
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".json"))) {
      const q = JSON.parse(readFileSync(path.join(dir, f), "utf8"));
      assert.equal(standalone(q), runtime(q), `${kind}/${f}`);
      assert.equal(standalone(q), kind === "valid", `${kind}/${f}`);
      n++;
    }
  }
  assert.ok(n >= 10);
});
