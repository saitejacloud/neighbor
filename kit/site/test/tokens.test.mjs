// The design tokens' colour pairs meet WCAG 2.2 AA in both colour schemes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const css = readFileSync(fileURLToPath(new URL("../web/tokens.css", import.meta.url)), "utf8");

function vars(block) {
  const out = {};
  for (const m of block.matchAll(/--(c-[a-z0-9-]+):\s*(#[0-9a-f]{6})\s*;/gi)) out[m[1]] = m[2].toLowerCase();
  return out;
}
const lightBlock = css.slice(css.indexOf(":root {"), css.indexOf("@media (prefers-color-scheme: dark)"));
const darkStart = css.indexOf("@media (prefers-color-scheme: dark)");
const darkBlock = css.slice(darkStart, css.indexOf("@media (pointer: coarse)"));
const light = vars(lightBlock);
const dark = { ...light, ...vars(darkBlock) };

const lum = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

// [foreground, background, minimum]: text pairs need 4.5, component boundaries and focus 3.
const TEXT_BGS = ["c-bg", "c-surface", "c-surface-2", "c-surface-3"];
const PAIRS = [
  ...TEXT_BGS.flatMap((bg) => [["c-on-surface", bg, 4.5], ["c-on-surface-variant", bg, 4.5], ["c-primary", bg, 4.5], ["c-link", bg, 4.5], ["c-danger", bg, 4.5], ["c-success", bg, 4.5], ["c-warning", bg, 4.5]]),
  ...["c-bg", "c-surface", "c-surface-2"].flatMap((bg) => [["c-outline", bg, 3], ["c-focus", bg, 3]]),
  ["c-on-primary", "c-primary", 4.5],
  ["c-on-primary-container", "c-primary-container", 4.5],
  ["c-primary", "c-primary-container", 4.5],
  ["c-on-success-container", "c-success-container", 4.5],
  ["c-success", "c-success-container", 4.5],
  ["c-on-warning-container", "c-warning-container", 4.5],
  ["c-on-danger", "c-danger", 4.5],
  ["c-on-danger-container", "c-danger-container", 4.5],
  ["c-danger", "c-danger-container", 4.5],
  ["c-on-surface-variant", "c-primary-container", 4.5],
  ["c-code-fg", "c-code-bg", 4.5],
  ["c-on-header", "c-header-bg", 4.5],
  ["c-on-header-variant", "c-header-bg", 4.5],
];

for (const [scheme, t] of [["light", light], ["dark", dark]]) {
  test(`tokens: every declared colour pair meets AA (${scheme})`, () => {
    const bad = [];
    for (const [fg, bg, min] of PAIRS) {
      assert.ok(t[fg] && t[bg], `${scheme}: missing --${fg} or --${bg}`);
      const r = contrast(t[fg], t[bg]);
      if (r < min) bad.push(`--${fg} on --${bg}: ${r.toFixed(2)}:1 (< ${min})`);
    }
    assert.deepEqual(bad, []);
  });
}

test("tokens: no web fonts or remote URLs", () => {
  assert.ok(!/@font-face|@import|url\(\s*["']?https?:/i.test(css));
});
