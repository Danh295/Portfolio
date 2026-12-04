import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Two CLAUDE.md conventions a reader can't be trusted to remember, checked over the source.
const SRC = new URL("../src/", import.meta.url).pathname;
const files = (ext) =>
  readdirSync(SRC, { recursive: true })
    .filter((f) => ext.test(f))
    .map((f) => [f, readFileSync(join(SRC, f), "utf8")]);

// Keyboard mode (html.kbd) pauses hover styling, so every selector with :hover starts with
// html:not(.kbd) (:global(...) in a module); a bare one lights up under a still mouse while the
// keys drive the page.
function bareHovers(css) {
  const preludes = css.replace(/\/\*[\s\S]*?\*\//g, "").match(/[^{}]+(?=\{)/g) ?? [];
  return preludes
    .flatMap((p) => p.split(","))
    .map((s) => s.trim())
    .filter((s) => s.includes(":hover"))
    .filter((s) => !/^(:global\()?html:not\(\.kbd\)/.test(s));
}

test("bareHovers finds a hover rule without the keyboard-mode guard", () => {
  assert.deepEqual(bareHovers("a:hover { x: 1 } html:not(.kbd) b:hover { x: 1 }"), ["a:hover"]);
  assert.deepEqual(bareHovers(":global(html:not(.kbd)) .x:hover, .y:hover {}"), [".y:hover"]);
  assert.deepEqual(bareHovers("/* .z:hover {} */ @media (hover: hover) { .a { x: 1 } }"), []);
});

test("every :hover rule is gated on html:not(.kbd)", () => {
  const bad = files(/\.css$/).flatMap(([f, css]) => bareHovers(css).map((s) => `${f}: ${s}`));
  assert.deepEqual(bad, []);
});

// A disable comment for a react-hooks rule makes the React Compiler skip the whole component or
// hook, silently; fix what the rule reports instead.
test("no eslint-disable comment names a react-hooks rule", () => {
  const bad = files(/\.(js|jsx|mjs)$/)
    .filter(([, src]) => /eslint-disable[^\n]*react-hooks/.test(src))
    .map(([f]) => f);
  assert.deepEqual(bad, []);
});
