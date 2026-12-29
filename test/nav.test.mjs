import { test } from "node:test";
import assert from "node:assert/strict";
import { projectRowName } from "@/lib/format";
import { parseHash, parsePath } from "@/lib/urls";
import {
  stepSelection,
  heroStops,
  EXP_LAST,
  SKILL_NAMES,
  SKILL_LAST,
  selectionLabel,
} from "@/lib/selection";
import { skills } from "@/lib/shell";
import { projects } from "@/data/projects";

test("parseHash / parsePath", () => {
  assert.deepEqual(parseHash(""), { sec: 0 });
  assert.deepEqual(parseHash("#experience"), { sec: 2 });
  assert.deepEqual(parseHash("#nope"), { sec: 0 });
  assert.deepEqual(parseHash("#projects/recall"), { slug: "recall" });
  assert.deepEqual(parseHash("#recall"), { slug: "recall" }, "older links");
  assert.deepEqual(parseHash("#projects/nope"), { sec: 1 });
  assert.deepEqual(parsePath("/Portfolio/projects/recall/", ""), { slug: "recall" });
  assert.deepEqual(parsePath("/projects/recall", ""), { slug: "recall" });
  assert.deepEqual(parsePath("/Portfolio/projects/nope/", ""), { sec: 0 });
  assert.deepEqual(parsePath("/Portfolio/", "#skills"), { sec: 3 });
});

const base = {
  activeSec: 0,
  heroSel: "head",
  sel: -1,
  expSel: -1,
  skillSel: -1,
  rulesSeen: false,
  listLength: projects.length,
};
const walk = (dir, from, n) => {
  let s = { ...base, ...from };
  const seen = [];
  for (let i = 0; i < n; i++) {
    const r = stepSelection(dir, s);
    if (!r) break;
    if (r.goSec) {
      const [sec, stop] = r.goSec;
      s = {
        ...s,
        activeSec: sec,
        heroSel: sec === 0 && stop ? stop : "head",
        sel: sec === 1 ? (stop ?? -1) : s.sel,
        expSel: sec === 2 ? (stop ?? -1) : s.expSel,
        skillSel: sec === 3 ? (stop ?? -1) : s.skillSel,
      };
    } else s = { ...s, ...r };
    seen.push(
      s.activeSec +
        ":" +
        (s.activeSec === 0
          ? s.heroSel
          : s.activeSec === 1
            ? s.sel
            : s.activeSec === 2
              ? s.expSel
              : s.skillSel),
    );
  }
  return seen;
};

test("j walks every stop top to bottom, then stops", () => {
  const seen = walk(1, {}, 100);
  assert.deepEqual(seen.slice(0, 3), ["0:more", "0:egg", "1:-1"]);
  assert.ok(seen.includes("1:" + (projects.length - 1)));
  assert.ok(seen.includes("2:" + EXP_LAST), "every role is a stop, none folded away");
  assert.ok(seen.includes("3:-1"), "the skills header is a stop");
  assert.ok(seen.includes("3:0") && seen.includes("3:" + SKILL_LAST), "so is every skill");
  assert.equal(seen.at(-1), "3:" + SKILL_LAST);
  assert.equal(stepSelection(1, { ...base, activeSec: 3, skillSel: SKILL_LAST }), null);
});

test("k from the bottom retraces j exactly", () => {
  const down = ["0:head", ...walk(1, {}, 100)];
  const up = walk(-1, { activeSec: 3, skillSel: SKILL_LAST }, 100);
  assert.deepEqual(["3:" + SKILL_LAST, ...up], [...down].reverse());
});

// The j/k stops are indices into the list the Skills component renders (buildSkills' output):
// they only line up while both keep coreTechStack's order and drop nothing.
test("the skill stops are the rendered skills, in order", () => {
  const rendered = skills.flatMap((g) => g.items.map((it) => it.name));
  assert.deepEqual(rendered, SKILL_NAMES);
});

test("rules chip joins the hero stops once seen", () => {
  assert.deepEqual(heroStops(true), ["head", "more", "rules", "egg"]);
  assert.deepEqual(stepSelection(1, { ...base, heroSel: "more", rulesSeen: true }), {
    heroSel: "rules",
  });
  assert.deepEqual(stepSelection(-1, { ...base, activeSec: 3 }), { goSec: [2, EXP_LAST] });
  assert.deepEqual(stepSelection(1, { ...base, activeSec: 3 }), { skillSel: 0 });
  assert.deepEqual(stepSelection(-1, { ...base, activeSec: 3, skillSel: 0 }), { skillSel: -1 });
});

test("the hero's stops are read out by name; everything else reads nothing", () => {
  const at = (s) => selectionLabel({ mode: "gui", view: null, ...base, ...s });
  assert.equal(at({}), "", "the hero's heading");
  assert.equal(at({ heroSel: "more" }), "more about me");
  assert.equal(at({ heroSel: "rules" }), "how to play");
  assert.equal(at({ heroSel: "egg" }), "egg minigame");
  assert.equal(at({ activeSec: 1, sel: 0, heroSel: "egg" }), "", "a row names itself");
  assert.equal(at({ mode: "term", heroSel: "egg" }), "", "terminal mode");
  assert.equal(at({ view: projects[0].slug, heroSel: "egg" }), "", "a project page");
});

// A11Y-01: a project row's name is fixed text, never read from the text the type-in blanks.
test("projectRowName: the row's text and place, then its purpose", () => {
  const row = {
    title: "recall",
    category: "web",
    org: "personal",
    year: 2026,
    purpose: "finds notes",
  };
  assert.equal(
    projectRowName(row, 1, 10),
    "02 recall web personal 2026, project 2 of 10: finds notes",
  );
  assert.equal(
    projectRowName(row, 0, 3, "07"),
    "07 recall web personal 2026, project 1 of 3: finds notes",
    "the number shown on the row, when a filter changes its place",
  );
});

// ARCH-03: the header's links come from SECTION_IDS, so a renamed or added section can't leave
// the nav behind. Each link's number is its section index and its key.
test("NAV_SECTIONS: every section but home, numbered as its index", async () => {
  const { NAV_SECTIONS, SECTION_IDS } = await import("@/lib/urls");
  assert.deepEqual(
    NAV_SECTIONS.map((s) => s.label),
    SECTION_IDS.slice(1),
  );
  NAV_SECTIONS.forEach((s) => {
    assert.equal(SECTION_IDS[s.n], s.label);
    assert.equal(s.tip, "jump to " + s.label);
  });
});
