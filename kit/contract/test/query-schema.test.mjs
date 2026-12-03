// Validates every example in kit/contract/examples against query.schema.json.
// valid/*.json must pass; invalid/*.json must fail.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const schema = JSON.parse(readFileSync(join(root, "query.schema.json"), "utf8"));
const validate = new Ajv2020({ strict: true, allErrors: true }).compile(schema);

function examples(kind) {
  const dir = join(root, "examples", kind);
  return readdirSync(dir).filter((f) => f.endsWith(".json")).sort()
    .map((f) => [f, JSON.parse(readFileSync(join(dir, f), "utf8"))]);
}

for (const [name, doc] of examples("valid")) {
  test(`valid example passes: ${name}`, () => {
    assert.ok(validate(doc), JSON.stringify(validate.errors));
  });
}

for (const [name, doc] of examples("invalid")) {
  test(`invalid example is rejected: ${name}`, () => {
    assert.equal(validate(doc), false);
  });
}

test("no property accepts free text: every string is const, enum or pattern-bound", () => {
  for (const [key, prop] of Object.entries(schema.properties)) {
    const bound = "const" in prop || "enum" in prop || "pattern" in prop;
    assert.ok(bound, `${key} is not bound to an enum, const or pattern`);
  }
  assert.equal(schema.additionalProperties, false);
});
