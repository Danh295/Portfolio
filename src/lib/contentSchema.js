// The content's shape, checked (pure: data in, a list of problems out; [] when it's fine).
// test/data.test.mjs runs it over src/data, so a malformed entry fails `npm test` instead of
// crashing a page or rendering a blank. Each problem names its field.

import { isRange } from "@/lib/dates";
import { isGithubLink, parseGithubRepo } from "@/lib/githubUrl.mjs";
import { mediaKey } from "@/lib/media";
import { expFile } from "@/lib/shell/fs";

const isText = (v) => typeof v === "string" && v.trim() !== "";
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
// An optional field set to undefined is left out, the way the page reads it (`media ?? []`).
const given = (obj, k) => obj[k] !== undefined;

// Stored as displayed (CLAUDE.md): the site's own names and dates are lowercase.
function lowercase(out, obj, fields) {
  for (const f of fields)
    if (isText(obj[f]) && obj[f] !== obj[f].toLowerCase()) out.push(`${f}: not lowercase`);
}

// A non-empty list of non-empty strings (tags, bullets, details).
function textList(out, name, v, { unique = false } = {}) {
  if (!Array.isArray(v)) return out.push(`${name}: not a list`);
  if (!v.length) return out.push(`${name}: empty`);
  v.forEach((s, i) => isText(s) || out.push(`${name}[${i}]: not a non-empty string`));
  if (unique && new Set(v).size !== v.length) out.push(`${name}: repeated entry`);
}

// Keys an object may have; anything else is a typo the page would silently ignore.
function onlyKeys(out, name, obj, allowed) {
  for (const k of Object.keys(obj))
    if (!allowed.includes(k)) out.push(`${name}${k}: unknown field`);
}

function isHttps(href) {
  if (typeof href !== "string") return false;
  try {
    const u = new URL(href);
    return u.protocol === "https:" && u.hostname !== "";
  } catch {
    return false;
  }
}

function links(out, v) {
  if (!Array.isArray(v)) return out.push("links: not a list");
  v.forEach((l, i) => {
    const at = `links[${i}].`;
    if (!l || typeof l !== "object") return out.push(`links[${i}]: not an object`);
    onlyKeys(out, at, l, ["label", "href"]);
    if (!isText(l.label)) out.push(at + "label: missing");
    if (!isHttps(l.href)) out.push(at + "href: not an https URL");
    // The sync and the repo check skip a link parseGithubRepo rejects: a repo whose owner its
    // page-name list wrongly holds would lose its stars and date, and the repo check would call
    // it missing from the site (if it's yours) or say nothing (if it isn't).
    else if (isGithubLink(l.href) && !parseGithubRepo(l.href))
      out.push(at + "href: a github.com link that is not a github.com/<owner>/<repo> page");
  });
}

// The shape src/lib/media.js reads: pictures `{ file, alt, caption }` whose file has a grid
// (scripts/make-media.mjs built it), or one `{ private }` saying why there's nothing to show.
function media(out, v, slug, grids) {
  if (!Array.isArray(v)) return out.push("media: not a list");
  if (!v.length) return out.push("media: empty (leave the field out instead)");
  const priv = v.filter((m) => isObject(m) && "private" in m).length;
  if (priv && v.length > 1) out.push("media: a private placeholder must be the only item");
  const files = v.map((m) => (isObject(m) ? m.file : undefined)).filter(Boolean);
  if (new Set(files).size !== files.length) out.push("media: a file is listed twice");
  v.forEach((m, i) => {
    const at = `media[${i}].`;
    if (!isObject(m)) return out.push(`media[${i}]: not an object`);
    if ("private" in m) {
      onlyKeys(out, at, m, ["private"]);
      if (!isText(m.private)) out.push(at + "private: say why there's nothing to show");
      return;
    }
    onlyKeys(out, at, m, ["file", "alt", "caption"]);
    for (const f of ["file", "alt", "caption"]) if (!isText(m[f])) out.push(at + f + ": missing");
    if (isText(m.file) && !grids[mediaKey(slug, m.file)])
      out.push(`${at}file: no grid for ${mediaKey(slug, m.file)} (run scripts/make-media.mjs)`);
  });
}

const PROJECT_TEXT = ["slug", "title", "org", "context", "timeline", "year", "purpose"];
const PROJECT_OPTIONAL = ["role", "location"];

/** What's wrong with one project; `categories` is projectCategories, `grids` media-grids.json. */
export function projectProblems(p, { categories, grids }) {
  const out = [];
  onlyKeys(out, "", p, [
    ...PROJECT_TEXT,
    ...PROJECT_OPTIONAL,
    "category",
    "bullets",
    "tags",
    "links",
    "media",
    "mediaSideBySide",
  ]);
  for (const f of PROJECT_TEXT)
    if (!isText(p[f])) out.push(`${f}: missing or not a non-empty string`);
  for (const f of PROJECT_OPTIONAL)
    if (given(p, f) && !isText(p[f])) out.push(`${f}: given but not a non-empty string`);
  if (isText(p.slug) && !/^[a-z0-9-]+$/.test(p.slug)) out.push("slug: not a-z, 0-9 and -");
  if (isText(p.year) && !/^\d{4}$/.test(p.year)) out.push("year: not a four-digit year");
  if (!categories.includes(p.category)) out.push(`category: ${p.category} is not a folder`);
  lowercase(out, p, ["title", "timeline"]);
  textList(out, "tags", p.tags, { unique: true });
  textList(out, "bullets", p.bullets);
  links(out, p.links);
  if (given(p, "media")) media(out, p.media, p.slug, grids);
  if (given(p, "mediaSideBySide") && (p.mediaSideBySide !== true || p.media?.length !== 2))
    out.push("mediaSideBySide: only true, with exactly two pictures");
  return out;
}

const JOB_TEXT = ["title", "company", "loc", "date", "summary"];

/** What's wrong with one experience entry; `slugs` is the set of project slugs. */
export function experienceProblems(e, { slugs }) {
  const out = [];
  onlyKeys(out, "", e, [...JOB_TEXT, "details", "tags", "project", "now"]);
  if (given(e, "now") && typeof e.now !== "boolean") out.push("now: not a boolean");
  for (const f of JOB_TEXT) if (!isText(e[f])) out.push(`${f}: missing or not a non-empty string`);
  if (isText(e.date) && !isRange(e.date)) out.push(`date: "${e.date}" doesn't read as a range`);
  lowercase(out, e, ["title", "loc", "date"]);
  textList(out, "details", e.details);
  // [] is fine here: a role without tags just isn't counted in the skills.
  if (given(e, "tags") && !(Array.isArray(e.tags) && !e.tags.length))
    textList(out, "tags", e.tags, { unique: true });
  if (given(e, "project") && !slugs.has(e.project)) out.push(`project: no project ${e.project}`);
  return out;
}

// The first repeated value of `key` across `items`, if any.
function repeated(items, key) {
  const seen = new Set();
  for (const it of items) {
    const k = key(it);
    if (seen.has(k)) return k;
    seen.add(k);
  }
}

/** Every problem in the site's content, each prefixed with the project or company it's from
 * (or its place in the list when that name is missing). */
export function contentProblems({ projects, categories, experience, grids }) {
  const slugs = new Set(projects.map((p) => p.slug));
  const name = (v, list, i) => (isText(v) ? v : `${list}[${i}]`);
  const out = [
    ...projects.flatMap((p, i) =>
      projectProblems(p, { categories, grids }).map((m) => `${name(p.slug, "projects", i)}: ${m}`),
    ),
    ...experience.flatMap((e, i) =>
      experienceProblems(e, { slugs }).map((m) => `${name(e.company, "experience", i)}: ${m}`),
    ),
  ];
  const slug = repeated(projects, (p) => p.slug);
  if (slug !== undefined) out.push(`slug: ${slug} is used twice`);
  // The shell names each job's file from its company, so two that make one name would clash.
  const files = experience.filter((e) => isText(e.company)).map(expFile);
  if (files.includes(expFile({ company: "" })))
    out.push("company: a company makes an empty shell file name");
  const file = repeated(files, (f) => f);
  if (file !== undefined) out.push(`company: two companies make the shell file ${file}`);
  return out;
}
