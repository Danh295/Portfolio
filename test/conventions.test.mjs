import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Two CLAUDE.md conventions a reader can't be trusted to remember, checked over the source.
// fileURLToPath, not .pathname: a checkout path with a space would be percent-encoded and read
// no files. An empty list fails, so a wrong path can't pass every check by finding nothing.
const SRC = fileURLToPath(new URL("../src/", import.meta.url));
const files = (ext) => {
  const found = readdirSync(SRC, { recursive: true })
    .filter((f) => ext.test(f))
    .map((f) => [f, readFileSync(join(SRC, f), "utf8")]);
  assert.ok(found.length > 0, `no ${ext} files under ${SRC}`);
  return found;
};

// Keyboard mode (html.kbd) pauses hover styling, so every selector with :hover starts with
// html:not(.kbd) (:global(...) in a module); a bare one lights up under a still mouse while the
// keys drive the page. And each sits in @media (hover: hover): a phone keeps :hover on
// the last thing tapped, so without it a tapped button stays filled until the next tap.
function bareHovers(css) {
  const bad = [];
  const open = []; // the preludes of the blocks around this point
  for (const [, prelude, brace] of css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .matchAll(/([^{};]*)([{};])/g)) {
    if (brace === "}") open.pop();
    if (brace !== "{") continue;
    const p = prelude.trim();
    const mouse = open.some((o) => /^@media \(hover: ?hover\)$/.test(o));
    open.push(p);
    if (p.startsWith("@")) continue; // an at-rule's prelude, such as @media (hover: hover)
    for (const sel of p.split(",").map((x) => x.trim()))
      if (sel.includes(":hover") && !(mouse && /^(:global\()?html:not\(\.kbd\)/.test(sel)))
        bad.push(sel);
  }
  return bad;
}

test("bareHovers finds a hover rule without the keyboard-mode guard or outside a mouse's query", () => {
  const mouse = (css) => `@media (hover: hover) { ${css} }`;
  const ok = "html:not(.kbd) b:hover";
  assert.deepEqual(bareHovers(mouse(`a:hover { x: 1; y: 2 } ${ok} { x: 1 }`)), ["a:hover"]);
  assert.deepEqual(bareHovers(mouse(":global(html:not(.kbd)) .x:hover, .y:hover {}")), [
    ".y:hover",
  ]);
  assert.deepEqual(bareHovers("/* .z:hover {} */ @media (hover: hover) { .a { x: 1 } }"), []);
  assert.deepEqual(bareHovers(mouse(`${ok} { x: 1 }`)), []);
  assert.deepEqual(bareHovers(`${ok} { x: 1 }`), [ok]);
  assert.deepEqual(bareHovers(`${mouse(".a { x: 1 }")} ${ok} { x: 1 }`), [ok], "after the query");
  assert.deepEqual(bareHovers(`@media (hover: none) { ${ok} { x: 1 } }`), [ok]);
});

test("every :hover rule is gated on html:not(.kbd), inside @media (hover: hover)", () => {
  const bad = files(/\.css$/).flatMap(([f, css]) => bareHovers(css).map((s) => `${f}: ${s}`));
  assert.deepEqual(bad, []);
});

// A disable comment for a react-hooks rule makes the React Compiler skip the whole component or
// hook, silently; fix what the rule reports instead.
function hooksDisables(src) {
  const comments = src.match(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g) ?? [];
  // A directive opens its comment (`// eslint-disable-…` or `/* eslint-disable …`) and names the
  // rule as react-hooks/<name>; a sentence that mentions both is not one.
  return comments.some((c) =>
    /^(\/\/|\/\*)\s*eslint-disable(-next-line|-line)?\b[\s\S]*react-hooks\//.test(c),
  );
}

test("hooksDisables finds a react-hooks disable, on one line or across several", () => {
  assert.equal(hooksDisables("// eslint-disable-next-line react-hooks/refs\n"), true);
  assert.equal(hooksDisables("/* eslint-disable\n   react-hooks/purity */"), true);
  assert.equal(
    hooksDisables("/* eslint-disable no-console */\nconst x = 1; // react-hooks"),
    false,
  );
  assert.equal(hooksDisables("// never eslint-disable a react-hooks rule\n"), false, "prose");
});

test("no eslint-disable comment names a react-hooks rule", () => {
  const bad = files(/\.(js|jsx|mjs)$/)
    .filter(([, src]) => hooksDisables(src))
    .map(([f]) => f);
  assert.deepEqual(bad, []);
});
