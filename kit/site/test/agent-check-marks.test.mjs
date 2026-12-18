// data-agent-check marks (kit/site/web/agent-check-marks.js) on the runtime assistant's controls,
// and the asker home page that carries the assistant so a page checker finds its chat there.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { AGENT_CHECK_MARKS, markAgentCheckControls } from "../web/agent-check-marks.js";

const repo = join(dirname(fileURLToPath(import.meta.url)), "../../..");

/** A tiny stand-in for a DOM root: elements by id, attribute selectors for marks. */
function fakeRoot(ids) {
  const els = ids.map((id) => ({ id, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k] ?? null; } }));
  return {
    els,
    querySelector(sel) {
      let m = /^#(.+)$/.exec(sel);
      if (m) return els.find((e) => e.id === m[1]) || null;
      m = /^\[data-agent-check="(.+)"\]$/.exec(sel);
      if (m) return els.find((e) => e.attrs["data-agent-check"] === m[1]) || null;
      throw new Error("unexpected selector " + sel);
    },
  };
}

test("marks the key field, its save button, the message box and Send", () => {
  const root = fakeRoot(["ns-key", "ns-apply", "ns-input", "ns-send", "other"]);
  assert.deepEqual(markAgentCheckControls(root).sort(), ["input", "key", "key-save", "send"]);
  const by = Object.fromEntries(root.els.map((e) => [e.id, e.attrs["data-agent-check"]]));
  assert.deepEqual(by, { "ns-key": "key", "ns-apply": "key-save", "ns-input": "input", "ns-send": "send", other: undefined });
  // Idempotent: a second pass (after a re-render) sets the same marks.
  assert.deepEqual(markAgentCheckControls(root).sort(), ["input", "key", "key-save", "send"]);
});

test("skips missing controls and never moves a mark a page already set elsewhere", () => {
  const root = fakeRoot(["ns-input", "ns-send", "page-box"]);
  root.els[2].setAttribute("data-agent-check", "input");
  assert.deepEqual(markAgentCheckControls(root), ["send"]);
  assert.equal(root.els[0].attrs["data-agent-check"], undefined);
  assert.deepEqual(markAgentCheckControls(null), []);
});

test("the runtime still renders every control the marks name", () => {
  const ui = readFileSync(join(repo, "runtime/ui.js"), "utf8");
  for (const id of Object.values(AGENT_CHECK_MARKS)) assert.match(ui, new RegExp('id="' + id + '"'), id);
});

test("the mount script marks the controls after boot and after re-renders", () => {
  const mount = readFileSync(join(repo, "kit/site/web/assistant-mount.js"), "utf8");
  assert.match(mount, /import \{ markAgentCheckControls \} from "\.\/agent-check-marks\.js"/);
  assert.ok((mount.match(/markAgentCheckControls\(/g) || []).length >= 2);
});

test("the asker home page carries the assistant (mount markup, script, layout)", () => {
  const html = readFileSync(join(repo, "asker/public/index.html"), "utf8");
  assert.match(html, /<script type="module" src="\/neighbor-site\/assistant-mount\.js"><\/script>/);
  assert.match(html, /<link rel="stylesheet" href="\/neighbor-site\/assistant\.css">/);
  assert.match(html, /id="assistant-status"[^>]*role="status"/);
  for (const slot of ["header", "chat", "agents", "settings"]) assert.match(html, new RegExp('data-ns-slot="' + slot + '"'), slot);
  // Not a numbered step: the CSS step counter counts .flow > .step only.
  assert.match(html, /<section class="assistant-card" id="assistant"/);
  // The no-key path stays: the code-built flow and the hand-off to /assistant.html.
  assert.match(html, /id="ask"/);
  assert.match(html, /href="\/assistant\.html"/);
});
