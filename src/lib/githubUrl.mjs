// The one GitHub URL parser: the sync, the repo check and the project page all read a repo
// out of a link with it. Pure, and a .mjs so the build scripts can import it under plain node.

const HOSTS = new Set(["github.com", "www.github.com"]);

// Top-level github.com pages that are not a user or org, so "github.com/<one of these>/<x>" is
// never a repo (github.com/orgs/acme, /sponsors/me, /features/actions...). The words of
// github.com/Mottie/github-reserved-names (reserved-names.json, read 2026-12-02; it says it is
// not complete) plus "solutions". A missed name is still read as a repo: the sync and the repo
// check ask GitHub for it, and the repo check reports a 404 as gone (that GitHub answers 404 for
// a page name is an inference). A name that is a real owner would hide its repos, so
// contentSchema fails any github.com link this parser rejects.
const RESERVED = new Set(
  (
    "about account admin advisories anonymous any api apps attributes auth billing blob blog " +
    "bounty branches business businesses c cache careers case-studies categories central " +
    "certification changelog chat cla cloud codereview codespaces collection collections " +
    "comments commit commits companies compare contact contributing cookbook copilot coupons " +
    "customer customer-stories customers dashboard dashboard-feed dashboards design develop " +
    "developer diff discover discussions downloads downtime editor editors edu education " +
    "enterprise enterprises events explore featured features feed files fixtures forked " +
    "garage ghost gist gists git-guides github-copilot graphs groups guide guides help " +
    "help-wanted home hooks hosting hovercards identity images inbox individual info " +
    "integration interfaces introduction invalid-email-address investors issues jobs join " +
    "journal journals lab labs languages launch layouts learn legal library linux listings " +
    "lists login logos logout mac maintenance malware man marketplace mcp mention mentioned " +
    "mentioning mentions migrating milestones mine mirrors mobile navigation network new news " +
    "newsletter newsroom none nonprofit nonprofits notices notifications oauth offer " +
    "open-source organisations organizations orgs pages partners payments personal plans " +
    "plugins popular popularity posts press preview pricing professional projects pulls raw " +
    "readme recommendations redeem releases render reply repos repositories resources restore " +
    "revert save-net-neutrality saved scraping search security services sessions settings " +
    "shareholders showcases signin signup site site-policy sitemap social-impact socials " +
    "solutions spam sponsors ssh staff starred stars static status statuses storage store " +
    "stories styleguide subscriptions suggest suggestion suggestions support suspended talks " +
    "teach teacher teachers teaching team teams ten terms timeline topic topics tos tour " +
    "train training translations tree trending undefined updates user-attachments username " +
    "users visualization w watching why-github wiki wikis windows works-with www0 www1 www2 " +
    "www3 www4 www5 www6 www7 www8 www9"
  ).split(" "),
);

/** Whether a link is on github.com at all (an http(s) URL on one of its hosts). */
export function isGithubLink(href) {
  try {
    const u = new URL(href);
    return (u.protocol === "https:" || u.protocol === "http:") && HOSTS.has(u.hostname);
  } catch {
    return false;
  }
}

/**
 * The repo a link points at, { owner, name, key: "owner/name" } as the link spells it, or null
 * when it isn't a GitHub repo page: another host (gist.github.com, github.com.example.org), a
 * profile link, or no URL at all. A path under the repo (/tree/main/src, /issues/3), a `.git`
 * suffix, a query or a hash still name the repo.
 */
export function parseGithubRepo(href) {
  if (!isGithubLink(href)) return null;
  const u = new URL(href);
  const [owner, rest] = u.pathname.split("/").filter(Boolean);
  const name = rest?.replace(/\.git$/, "");
  if (
    !owner ||
    !name ||
    RESERVED.has(owner.toLowerCase()) ||
    !/^[\w.-]+$/.test(owner) ||
    !/^[\w.-]+$/.test(name)
  )
    return null;
  return { owner, name, key: `${owner}/${name}` };
}

/**
 * "owner/name" for every GitHub repo the projects link (`projects[].links[].href`), once each
 * however it is cased, in the order first linked.
 */
export function linkedRepos(projects) {
  const seen = new Map();
  for (const p of projects)
    for (const l of p.links || []) {
      const r = parseGithubRepo(l.href);
      if (r && !seen.has(r.key.toLowerCase())) seen.set(r.key.toLowerCase(), r.key);
    }
  return [...seen.values()];
}

/** A snapshot's `repos` entry for a repo key, found whatever the case. */
export function findRepo(repos, key) {
  if (repos[key]) return repos[key];
  const k = key.toLowerCase();
  const hit = Object.keys(repos).find((r) => r.toLowerCase() === k);
  return hit ? repos[hit] : undefined;
}

/**
 * "owner/name" as GitHub spells it for a repo key: the casing of the record's own `url`
 * (GitHub's html_url), else the snapshot key it was found under, else `key` as linked.
 */
export function canonicalRepo(repos, key) {
  const info = findRepo(repos, key);
  if (!info) return key;
  const fromUrl = typeof info.url === "string" ? parseGithubRepo(info.url) : null;
  if (fromUrl) return fromUrl.key;
  const k = key.toLowerCase();
  return Object.keys(repos).find((r) => r.toLowerCase() === k) ?? key;
}
