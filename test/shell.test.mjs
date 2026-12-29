import { test } from "node:test";
import assert from "node:assert/strict";
import { resolve } from "@/lib/shell/fs";
import { shell } from "@/lib/shell";
import { histStep } from "@/lib/shell/history";
import { commandRow, outputStart } from "@/lib/shell/spec";
import { site } from "@/config/site";

const run = (line, cwd = []) => shell.runLine(line, "embed", { cwd });
const errs = (r) => r.out.filter((l) => l.t === "err").map((l) => l.text);

test("resolve: ~, /, /home/danny, . and ..", () => {
  assert.deepEqual(resolve(["projects"], ".."), []);
  assert.deepEqual(resolve(["projects"], "../.."), []);
  assert.deepEqual(resolve(["projects"], "~"), []);
  assert.deepEqual(resolve(["projects"], "/"), []);
  assert.deepEqual(resolve([], "projects/hackathon/"), ["projects", "hackathon"]);
  assert.deepEqual(resolve(["skills"], "./../projects"), ["projects"]);
  assert.deepEqual(resolve(["skills"], "/home/danny"), []);
  assert.deepEqual(resolve([], "/home/danny/projects"), ["projects"]);
});

test("cd /home/danny works (it's what pwd prints)", () => {
  const r = run("cd /home/danny/projects");
  assert.deepEqual(errs(r), []);
  assert.deepEqual(r.cwd, ["projects"]);
  assert.match(run("pwd", ["projects"]).out.at(-1).text, /^\/home\/danny\/projects$/);
});

test("findFile: exact paths, bare names, unique prefixes only", () => {
  const { findFile } = shell.fs;
  assert.equal(findFile([], "about").parts.join("/"), "about.txt");
  assert.equal(findFile([], "contact").parts.join("/"), "contact.vcf");
  assert.equal(findFile([], "ieso").node.k, "exp");
  assert.equal(findFile([], "tools").node.k, "skills");
  assert.equal(findFile([], "recall").node.slug, "recall");
  assert.equal(findFile([], "ppeo").node.slug, "ppeo-scan");
  assert.equal(findFile([], "p"), null, "ambiguous prefix");
  assert.equal(findFile([], "nope/recall"), null, "a folder in the path must exist");
  assert.equal(findFile(["projects"], "hackathon/recall.md").node.slug, "recall");
});

test("cat about / cat nope/a", () => {
  assert.deepEqual(errs(run("cat about")), []);
  assert.equal(errs(run("cat nope/a")).length, 1);
});

test("&& stops at the first failing command; clear wipes earlier output", () => {
  const r = run("cat nope && ls");
  assert.equal(errs(r).length, 1);
  assert.ok(!r.out.some((l) => l.t === "ls"));
  const c = run("ls && clear && pwd");
  assert.equal(c.fx.clear, true);
  assert.ok(!c.out.some((l) => l.t === "ls"));
});

test("tab completion", () => {
  const c = (s, cwd = []) => shell.complete(s, cwd);
  assert.deepEqual(c("pw"), { input: "pwd " });
  assert.deepEqual(c(" pw"), { input: "pwd " }, "leading space");
  assert.deepEqual(c("cd .."), { input: "cd ../" });
  assert.deepEqual(c("cd ~"), { input: "cd ~/" });
  assert.deepEqual(c("cd proj"), { input: "cd projects/" });
  assert.equal(c("cd ab"), null, "cd offers folders only");
  assert.deepEqual(c("cat ab"), { input: "cat about.txt" });
  assert.deepEqual(c("EXPORT THEME=l"), { input: "export THEME=light" });
  const m = c("ls projects/");
  assert.ok(m.matches.includes("hackathon"));
  assert.deepEqual(c("cat ."), { input: "cat .eggrc" }, "dotfiles when asked for");
});

test("unknown commands and odd input don't throw", () => {
  for (const line of [
    "",
    "   ",
    "&&",
    "cd",
    "cat",
    "ls ~/../../..",
    "vim",
    "rm -rf /",
    "__proto__",
    "constructor",
  ])
    assert.doesNotThrow(() => run(line), line);
});

// ↑/↓ prompt history (hi: how far back from the newest entry; -1 is the fresh prompt).
const HIST = ["ls", "cd projects", "pwd"];

test("histStep: ↑ from the fresh prompt recalls the newest entry", () => {
  assert.deepEqual(histStep(HIST, -1, 1), { hi: 0, input: "pwd" });
});

test("histStep: ↑ at the oldest entry stays there (and recalls it again)", () => {
  assert.deepEqual(histStep(HIST, 2, 1), { hi: 2, input: "ls" });
});

test("histStep: ↑ with no history does nothing", () => {
  assert.equal(histStep([], -1, 1), null);
});

test("histStep: ↓ steps to the next newer entry", () => {
  assert.deepEqual(histStep(HIST, 1, -1), { hi: 0, input: "pwd" });
});

test("histStep: ↓ from the newest entry is back at an empty fresh prompt", () => {
  assert.deepEqual(histStep(HIST, 0, -1), { hi: -1, input: "" });
});

test("histStep: ↓ at the fresh prompt keeps what's typed", () => {
  assert.equal(histStep(HIST, -1, -1), null);
  assert.equal(histStep([], -1, -1), null);
});

// A project's media in the terminal: `cat` prints a reference to each picture (the line
// component fits its ASCII to the screen's width) and, for a private project, the locked
// message. In the embedded shell cat opens the page instead, so it prints neither.
test("cat a project in the full terminal: its pictures as art lines with their captions", () => {
  const r = shell.runLine("cat crapos", "term", { cwd: [] });
  assert.deepEqual(errs(r), []);
  const art = r.out.filter((l) => l.t === "art");
  assert.equal(art.length, 1);
  assert.equal(art[0].key, "crapos/boot");
  assert.match(art[0].caption, /^[a-z]/);
  assert.ok(art[0].alt, "the art line carries the picture's alt text");
  const two = shell.runLine("cat anifriend", "term", { cwd: [] }).out.filter((l) => l.t === "art");
  assert.deepEqual(
    two.map((l) => l.key),
    ["anifriend/companions", "anifriend/pipeline"],
  );
});

test("cat a private project prints the locked message and why, not a picture", () => {
  const out = shell.runLine("cat ppeo", "term", { cwd: [] }).out;
  assert.ok(!out.some((l) => l.t === "art"));
  assert.ok(out.some((l) => l.t === "txt" && l.text === "[ access denied: proprietary ]"));
  assert.ok(out.some((l) => l.t === "dim" && /city of waterloo/.test(l.text)));
});

test("cat a project without media prints no art", () => {
  const out = shell.runLine("cat portfolio", "term", { cwd: [] }).out;
  assert.ok(!out.some((l) => l.t === "art"));
});

test("in the embedded shell cat opens the page and prints no art", () => {
  const out = run("cat crapos").out;
  assert.ok(!out.some((l) => l.t === "art"));
});

const labels = (variant, cwd) => commandRow(variant, cwd).map((c) => c.label);

test("command rows: each shell's own list, with cd .. first inside a folder", () => {
  assert.deepEqual(labels("embed", []), [
    "ls",
    "cd projects",
    "cd experience",
    "cd skills",
    "whoami",
    "cat resume.md",
    "help",
  ]);
  assert.equal(labels("term", []).length, 10);
  assert.ok(!labels("term", []).includes("cd .."));
  for (const variant of ["term", "embed"])
    assert.deepEqual(labels(variant, ["projects"]), ["cd ..", ...labels(variant, [])]);
});

test("command rows: terminal mode's ten keep the digits 0-9, cd .. has none", () => {
  const row = commandRow("term", ["projects"]);
  assert.deepEqual(
    row.map((c) => c.digit),
    [undefined, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  );
  assert.equal(row.find((c) => c.digit === 3).label, "tree projects");
  assert.equal(row.find((c) => c.digit === 7).label, "cat resume.md");
  assert.ok(commandRow("embed", []).every((c) => c.digit === undefined));
});

test("command rows: every command runs without an error from every folder", () => {
  const folders = (node, at) => [
    at,
    ...Object.entries(node.c)
      .filter(([, n]) => n.t === "dir")
      .flatMap(([name, n]) => folders(n, [...at, name])),
  ];
  const all = folders(shell.fs.root, []);
  assert.ok(all.length > 4, "found the folders");
  for (const variant of ["term", "embed"])
    for (const cwd of all)
      for (const { label, cmd } of commandRow(variant, cwd))
        assert.deepEqual(errs(shell.runLine(cmd, variant, { cwd })), [], `${label} in ${cwd}`);
});

test("command rows: a cd button goes there and lists the folder", () => {
  const press = (label, cwd) =>
    shell.runLine(commandRow("embed", cwd).find((c) => c.label === label).cmd, "embed", { cwd });
  const projects = press("cd projects", ["skills"]);
  assert.deepEqual(projects.cwd, ["projects"]);
  assert.equal(projects.fx.sec, 1);
  assert.ok(projects.out.some((l) => l.t === "ls"));
  const up = press("cd ..", ["projects", "hackathon"]);
  assert.deepEqual(up.cwd, ["projects"]);
  assert.ok(up.out.some((l) => l.t === "ls"));
});

test("a try: line works from any folder, not only where it was printed", () => {
  for (const line of ["cat resume.pdf", "cat projects", "xdg-open projects"]) {
    const hint = run(line).out.find((l) => l.t === "hint");
    assert.deepEqual(errs(run(hint.cmd ?? hint.text, ["skills"])), [], hint.text);
  }
});

test("xdg-open on the egg suggests ./egg, however it was named", () => {
  const hint = (line, cwd) => run(line, cwd).out.find((l) => l.t === "hint");
  for (const [line, cwd] of [
    ["xdg-open egg", []],
    ["xdg-open ./egg", []],
    ["xdg-open ../egg", ["projects"]],
    ["xdg-open ~/egg", ["projects"]],
  ]) {
    const h = hint(line, cwd);
    assert.equal(h.text, "./egg", line);
    assert.deepEqual(errs(run(h.cmd ?? h.text, cwd)), [], line);
  }
});

test("cat resume.md prints the resume, however it's named, and leaves the page alone", () => {
  for (const line of ["cat resume.md", "cat resume"]) {
    const r = run(line);
    assert.deepEqual(errs(r), [], line);
    const said = r.out.map((l) => [l.text, l.k, l.v].filter(Boolean).join(" ")).join("\n");
    assert.match(said, /danny hu[^]*education[^]*technical skills[^]*IESO[^]*opera ai/, line);
    const links = r.out.filter((l) => l.t === "link").map((l) => l.href);
    for (const repo of [/github\.com\/Danh295$/, /HackCanada26$/, /PuppetMaster$/])
      assert.ok(
        links.some((href) => repo.test(href)),
        `${line}: ${repo}`,
      );
    assert.deepEqual(r.fx, {}, "no section to scroll to");
    const hint = r.out.at(-1);
    assert.deepEqual([hint.t, hint.text], ["hint", "xdg-open resume.pdf"]);
    assert.equal(run(hint.cmd, ["skills"]).fx.href, site.resume);
  }
});

test("a command whose whole output is the resume is read from its first line, any other from its end", () => {
  const before = run("ls").out;
  const start = (line, cwd) => outputStart([...before, ...run(line, cwd).out]);
  for (const line of ["cat resume.md", "cat resume", "cd ~ && cat resume.md"])
    assert.equal(start(line), before.length, line);
  // `clear` drops the echoed command too, so the resume itself is the first line.
  assert.equal(outputStart(run("clear && cat resume.md").out), 0);
  for (const line of [
    "whoami",
    "cat resume.pdf",
    "ls && cat resume.md",
    "cat about.txt resume.md",
    "cat resume.md && mail",
    "cat resume.md && cat nope",
  ])
    assert.equal(start(line), -1, line);
  assert.equal(outputStart([...run("cat resume.md").out, ...run("whoami").out]), -1, "then whoami");
  assert.equal(outputStart([]), -1);
});

test("xdg-open opens the resume page for either resume file", () => {
  for (const line of ["xdg-open resume.pdf", "xdg-open resume.md", "xdg-open resume"])
    assert.equal(run(line).fx.href, site.resume, line);
});

test("resume.pdf sends you to the text copy, and vim shows it as markdown", () => {
  for (const out of [run("cat resume.pdf").out, run("vim resume.pdf").out])
    assert.ok(out.some((l) => l.t === "hint" && l.cmd === "cat ~/resume.md"));
  const { lines } = shell.runLine("vim resume.md", "term", { cwd: [] }).fx.vim;
  assert.equal(lines[0], "# danny hu");
  assert.ok(lines.includes("## education"));
  assert.ok(lines.some((l) => l.startsWith("- developing a Python")));
  assert.ok(lines.includes("https://github.com/Danh295/PuppetMaster"));
  const binary = shell.runLine("vim resume.pdf", "term", { cwd: [] }).fx.vim.lines;
  assert.match(binary.at(-1), /cat resume\.md/);
});

test("ls and help name resume.md", () => {
  const names = run("ls")
    .out.at(-1)
    .items.map((i) => i.label);
  assert.ok(names.indexOf("resume.md") < names.indexOf("resume.pdf"), names.join(" "));
  const [help] = run("help").out.filter((l) => l.t === "help");
  assert.ok(help.left.some(([, what]) => what.includes("resume.md")));
});
