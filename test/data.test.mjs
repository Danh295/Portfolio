import { test } from "node:test";
import assert from "node:assert/strict";
import { projects, projectCategories } from "@/data/projects";
import { experienceEntries } from "@/data/experience";
import { coreTechStack, courses, homeContent, whoamiFacts } from "@/data/home";
import { buildItems, buildSkills } from "@/lib/skills";
import { contentProblems } from "@/lib/contentSchema";
import grids from "@/data/media-grids.json" with { type: "json" };

// The shape of every project and job (src/lib/contentSchema.js): field types, links, media,
// casing, dates and the job → project links. A problem names the entry and the field.
test("the content matches its schema", () => {
  assert.deepEqual(
    contentProblems({
      projects,
      categories: projectCategories,
      experience: experienceEntries,
      grids,
    }),
    [],
  );
});

// A hackathon is a team effort, so it says how big the team was and which part was Danny's:
// "solo", or "team of N · what i built" (a team always names the part).
test("every hackathon says the team size and, for a team, which part was Danny's", () => {
  for (const p of projects.filter((p) => p.category === "hackathon")) {
    assert.match(p.role ?? "", /^(solo|team of \d+ · .+)$/, p.slug + " role");
  }
});

test("at most one current role", () => {
  assert.ok(experienceEntries.filter((e) => e.now).length <= 1);
});

test("whoami facts come from the hero's facts", () => {
  const working = homeContent.facts.find((f) => f.key === "working");
  const row = whoamiFacts.find((f) => f.k === "working");
  if (working) assert.equal(row.v, working.value + working.org);
  else assert.equal(row, undefined, "no working row once the role has ended");
});

// The hero's "working … @ <org>" is tied to an experience entry by company name (it shows
// only while that role is current), so a typo would hide it silently.
test("the working fact names an experience entry's company", async () => {
  const src = await import("node:fs").then((fs) =>
    fs.readFileSync(new URL("../src/data/home.js", import.meta.url), "utf8"),
  );
  const org = src.match(/key: "working",[^}]*org: "([^"]+)"/)?.[1];
  assert.ok(org, "home.js has a working fact");
  assert.ok(
    experienceEntries.some((e) => e.company === org),
    org + " is no experience entry's company",
  );
  const working = homeContent.facts.find((f) => f.key === "working");
  const current = experienceEntries.some((e) => e.now && e.company === org);
  assert.equal(!!working, current, "shown exactly while the role is current");
});

// Every skill row must be used by something, or its bar would be empty.
const allSources = { projects, jobs: experienceEntries, courses };
test("every skill is used by a project, a job or a course", () => {
  const unused = buildSkills(coreTechStack, allSources)
    .flatMap((g) => g.items)
    .filter((i) => i.used === 0)
    .map((i) => i.name);
  assert.deepEqual(unused, []);
});

test("Git is used by every item", () => {
  const total = buildItems(allSources).length;
  const git = buildSkills(coreTechStack, allSources)
    .flatMap((g) => g.items)
    .find((i) => i.name === "Git");
  assert.equal(git.used, total);
});
