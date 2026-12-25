import { test } from "node:test";
import assert from "node:assert/strict";
import { contentProblems, experienceProblems, projectProblems } from "@/lib/contentSchema";

const CATEGORIES = ["professional", "hackathon", "personal"];
const GRIDS = { "demo/boot": { w: 10, h: 10, widths: [10], cols: 1, rows: 1, cells: "0" } };
const ctx = { categories: CATEGORIES, grids: GRIDS };

const project = (over = {}) => ({
  slug: "demo",
  title: "demo",
  category: "personal",
  org: "personal project",
  context: "a test fixture",
  timeline: "jan 2026 – feb 2026",
  year: "2026",
  purpose: "exists to be checked",
  bullets: ["did a thing"],
  tags: ["Python", "Git"],
  links: [{ label: "GitHub", href: "https://github.com/example/demo" }],
  ...over,
});

// A problem names the field it is about, so a failing data test points at the line to fix.
const flags = (problems, field) =>
  assert.ok(
    problems.some((p) => p.includes(field)),
    `expected a problem about ${field}, got ${JSON.stringify(problems)}`,
  );

test("a valid project has no problems", () => {
  assert.deepEqual(projectProblems(project(), ctx), []);
});

test("tags must be an array: a string would pass a length check and crash tags.join", () => {
  flags(projectProblems(project({ tags: "ab" }), ctx), "tags");
});

test("tags and bullets: at least one, each a non-empty string, no repeated tag", () => {
  flags(projectProblems(project({ tags: [] }), ctx), "tags");
  flags(projectProblems(project({ tags: ["Python", ""] }), ctx), "tags");
  flags(projectProblems(project({ tags: ["Python", 3] }), ctx), "tags");
  flags(projectProblems(project({ tags: ["Python", "Python"] }), ctx), "tags");
  flags(projectProblems(project({ bullets: "did a thing" }), ctx), "bullets");
  flags(projectProblems(project({ bullets: [] }), ctx), "bullets");
  flags(projectProblems(project({ bullets: [["nested"]] }), ctx), "bullets");
});

test("required text fields are non-empty strings; slug and year have their formats", () => {
  for (const f of ["slug", "title", "org", "context", "timeline", "year", "purpose"]) {
    flags(projectProblems(project({ [f]: undefined }), ctx), f);
    flags(projectProblems(project({ [f]: "  " }), ctx), f);
  }
  flags(projectProblems(project({ title: ["demo"] }), ctx), "title");
  flags(projectProblems(project({ slug: "Demo Project" }), ctx), "slug");
  flags(projectProblems(project({ year: "26" }), ctx), "year");
  flags(projectProblems(project({ year: 2026 }), ctx), "year");
});

test("the category is one of the folders", () => {
  flags(projectProblems(project({ category: "school" }), ctx), "category");
  flags(projectProblems(project({ category: undefined }), ctx), "category");
});

test("links: a list (empty is fine) of a label and an https URL that parses", () => {
  assert.deepEqual(projectProblems(project({ links: [] }), ctx), []);
  flags(projectProblems(project({ links: undefined }), ctx), "links");
  flags(
    projectProblems(project({ links: { label: "GitHub", href: "https://x.dev" } }), ctx),
    "links",
  );
  flags(projectProblems(project({ links: [{ href: "https://x.dev" }] }), ctx), "links[0].label");
  flags(
    projectProblems(project({ links: [{ label: "x", href: "http://x.dev" }] }), ctx),
    "links[0].href",
  );
  flags(
    projectProblems(project({ links: [{ label: "x", href: "https://" }] }), ctx),
    "links[0].href",
  );
  flags(projectProblems(project({ links: [{ label: "x" }] }), ctx), "links[0].href");
  flags(
    projectProblems(project({ links: [{ label: "x", href: "https://x.dev", hrf: 1 }] }), ctx),
    "links[0].hrf",
  );
});

test("links: a github.com link names a repo, so a page name never hides a real one", () => {
  const link = (label, href) => projectProblems(project({ links: [{ label, href }] }), ctx);
  assert.deepEqual(link("GitHub", "https://github.com/example/demo/tree/main"), []);
  assert.deepEqual(link("GitHub", "https://gitlab.com/example/demo"), []); // not github.com
  flags(link("GitHub", "https://github.com/example"), "links[0].href"); // a profile
  flags(link("GitHub", "https://github.com/team/demo"), "links[0].href"); // a page, not an owner
  // whatever the label says
  flags(link("source", "https://github.com/team/demo"), "links[0].href");
  flags(link("github", "https://www.github.com/example"), "links[0].href");
});

test("role and location are optional, but a non-empty string when given", () => {
  assert.deepEqual(projectProblems(project({ role: "solo", location: "waterloo, on" }), ctx), []);
  flags(projectProblems(project({ role: "" }), ctx), "role");
  flags(projectProblems(project({ location: ["waterloo"] }), ctx), "location");
});

test("an unknown field is a typo, not silently ignored", () => {
  flags(projectProblems(project({ tag: ["Python"] }), ctx), "tag:");
  flags(projectProblems(project({ link: [] }), ctx), "link:");
});

const pic = (over = {}) => ({
  file: "boot",
  alt: "a terminal booting",
  caption: "booting",
  ...over,
});

test("media: optional; pictures need a file the build made, alt and caption", () => {
  assert.deepEqual(projectProblems(project({ media: [pic()] }), ctx), []);
  flags(projectProblems(project({ media: [] }), ctx), "media");
  flags(projectProblems(project({ media: pic() }), ctx), "media");
  flags(projectProblems(project({ media: [pic({ file: "nope" })] }), ctx), "media[0].file");
  flags(projectProblems(project({ media: [pic({ alt: undefined })] }), ctx), "media[0].alt");
  flags(projectProblems(project({ media: [pic({ caption: "" })] }), ctx), "media[0].caption");
  flags(projectProblems(project({ media: [pic({ src: "x.png" })] }), ctx), "media[0].src");
  flags(projectProblems(project({ media: [pic(), pic()] }), ctx), "media");
});

test("mediaSideBySide: only true, and only with two pictures", () => {
  const pair = (over) =>
    projectProblems(project({ media: [pic(), pic()], mediaSideBySide: true, ...over }), ctx);
  assert.ok(!pair().some((s) => s.startsWith("mediaSideBySide")));
  flags(pair({ media: [pic()] }), "mediaSideBySide");
  flags(pair({ media: undefined }), "mediaSideBySide");
  flags(pair({ mediaSideBySide: "yes" }), "mediaSideBySide");
});

test("media: a private placeholder says why, and is the only item", () => {
  assert.deepEqual(
    projectProblems(project({ media: [{ private: "built for a client" }] }), ctx),
    [],
  );
  flags(projectProblems(project({ media: [{ private: "" }] }), ctx), "media[0].private");
  flags(projectProblems(project({ media: [{ private: "why" }, pic()] }), ctx), "media");
  flags(projectProblems(project({ media: [{ private: "why", alt: "x" }] }), ctx), "media[0].alt");
});

// CLAUDE.md: casing is stored as displayed, and Danny's own project names and dates are
// lowercase. Roles and locations can name products and places ("Live2D", "University of
// Toronto"), so they, like orgs and tags, keep their own casing.
test("a project's title and timeline are lowercase; roles and locations keep their casing", () => {
  flags(projectProblems(project({ title: "CrapOS" }), ctx), "title");
  flags(projectProblems(project({ timeline: "Jan 2026" }), ctx), "timeline");
  const named = project({ role: "team of 4 · Live2D avatar", location: "University of Toronto" });
  assert.deepEqual(projectProblems(named, ctx), []);
});

const job = (over = {}) => ({
  title: "software developer (co-op)",
  company: "City of Waterloo",
  loc: "waterloo, on",
  date: "jan 2026 – apr 2026",
  summary: "built a thing",
  details: ["built it well"],
  ...over,
});
const jobCtx = { slugs: new Set(["demo"]) };

test("a valid experience entry has no problems; tags and project are optional", () => {
  assert.deepEqual(experienceProblems(job(), jobCtx), []);
  assert.deepEqual(experienceProblems(job({ tags: ["Python"], project: "demo" }), jobCtx), []);
});

test("experience: required text, details a list of strings, tags a list when given", () => {
  for (const f of ["title", "company", "loc", "date", "summary"])
    flags(experienceProblems(job({ [f]: undefined }), jobCtx), f);
  flags(experienceProblems(job({ details: "built it" }), jobCtx), "details");
  flags(experienceProblems(job({ details: [] }), jobCtx), "details");
  flags(experienceProblems(job({ tags: "Python" }), jobCtx), "tags");
  flags(experienceProblems(job({ summery: "typo" }), jobCtx), "summery");
});

test("experience: a project link names a real project", () => {
  flags(experienceProblems(job({ project: "nope" }), jobCtx), "project");
});

// isCurrent reads the date for the "● now" badge; one it can't read would never be current.
test("experience: the date is a range isCurrent can read, in lowercase", () => {
  flags(experienceProblems(job({ date: "sometime" }), jobCtx), "date");
  flags(experienceProblems(job({ date: "smarch 2026 – apr 2026" }), jobCtx), "date");
  flags(experienceProblems(job({ date: "jan 2026 – whenever" }), jobCtx), "date");
  flags(experienceProblems(job({ date: "Jan 2026 – Apr 2026" }), jobCtx), "date");
  assert.deepEqual(experienceProblems(job({ date: "sep 2026 – present" }), jobCtx), []);
  assert.deepEqual(experienceProblems(job({ date: "2024 – 2025" }), jobCtx), []);
  flags(experienceProblems(job({ title: "Developer" }), jobCtx), "title");
});

const content = (over = {}) => ({
  projects: [project()],
  categories: CATEGORIES,
  experience: [job({ project: "demo" })],
  grids: GRIDS,
  ...over,
});

test("contentProblems: [] for valid content; each problem says which entry it is from", () => {
  assert.deepEqual(contentProblems(content()), []);
  const problems = contentProblems(
    content({ projects: [project({ tags: "ab" })], experience: [job({ details: "x" })] }),
  );
  assert.deepEqual(problems, ["demo: tags: not a list", "City of Waterloo: details: not a list"]);
});

test("contentProblems: slugs are unique, and companies too (they become file names)", () => {
  flags(contentProblems(content({ projects: [project(), project()] })), "slug");
  flags(
    contentProblems(content({ experience: [job(), job({ company: "city of waterloo" })] })),
    "company",
  );
});

test("contentProblems: a job may only link a project that exists in this content", () => {
  flags(contentProblems(content({ experience: [job({ project: "gone" })] })), "project");
});

// experienceEntries carries `now`, derived from `date` at build time (src/data/experience.js).
test("experience: the derived now is a boolean", () => {
  assert.deepEqual(experienceProblems(job({ now: false }), jobCtx), []);
  flags(experienceProblems(job({ now: "yes" }), jobCtx), "now");
});

// Review follow-ups (2026-12-01).
test("media: a bare string or number is a problem, not a crash", () => {
  flags(projectProblems(project({ media: ["boot"] }), ctx), "media[0]");
  flags(projectProblems(project({ media: [3] }), ctx), "media[0]");
});

test("an optional field set to undefined counts as left out, as the page reads it", () => {
  const p = project({ media: undefined, role: undefined, location: undefined });
  assert.deepEqual(projectProblems(p, ctx), []);
  assert.deepEqual(experienceProblems(job({ tags: undefined, project: undefined }), jobCtx), []);
});

test("experience: loc is lowercase (a city or region)", () => {
  flags(experienceProblems(job({ loc: "Waterloo, ON" }), jobCtx), "loc");
});

// The shell names each job's file from its company (src/lib/shell/fs.js expFile).
test("contentProblems: two companies that make the same shell file are a clash", () => {
  const two = [job(), job({ company: "City-of-Waterloo" })];
  flags(contentProblems(content({ experience: two })), "company");
  flags(contentProblems(content({ experience: [job({ company: "!!" })] })), "company");
});

test("contentProblems: an entry missing its name is labelled by its place in the list", () => {
  const problems = contentProblems(
    content({
      projects: [project({ slug: undefined })],
      experience: [job({ company: undefined })],
    }),
  );
  assert.ok(
    problems.some((p) => p.startsWith("projects[0]: slug")),
    JSON.stringify(problems),
  );
  assert.ok(
    problems.some((p) => p.startsWith("experience[0]: company")),
    JSON.stringify(problems),
  );
});

// A role without tags isn't counted in the skills (src/data/experience.js); [] reads the same.
test("experience: empty tags count as no tags", () => {
  assert.deepEqual(experienceProblems(job({ tags: [] }), jobCtx), []);
});
