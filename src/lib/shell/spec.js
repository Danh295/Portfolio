// Command table for the fake shell.
// SPEC[cmd] = [minArgs, maxArgs, allowedFlags]; "*" accepts anything unchecked.

export const SPEC = {
  help: [0, 0, ""],
  whoami: [0, 0, ""],
  about: [0, 0, ""],
  ls: [0, 1, "la"],
  cd: [0, 1, ""],
  pwd: [0, 0, ""],
  tree: [0, 1, ""],
  cat: [1, 9, ""],
  vim: [1, 1, ""],
  vi: [1, 1, ""],
  less: [1, 1, ""],
  grep: [1, 9, ""],
  "xdg-open": [1, 1, ""],
  mail: [0, 0, ""],
  git: [1, 1, ""],
  history: [0, 0, ""],
  export: [1, 1, ""],
  set: [1, 2, ""],
  clear: [0, 0, ""],
  exit: [0, 0, ""],
  date: [0, 0, ""],
  uname: [0, 0, "a"],
  echo: [0, 99, "*"],
  sudo: [0, 99, "*"],
  "./egg": [0, 0, ""],
  "./app": [0, 1, "*"],
};

export const ALIAS = {
  ":help": "help",
  ":h": "help",
  ":q": "exit",
  ":q!": "exit",
  ":wq": "exit",
  ":x": "exit",
};

export const USAGE = {
  cat: "cat <file…>",
  vim: "vim <file>",
  vi: "vi <file>",
  less: "less <file>",
  grep: "grep <term>",
  "xdg-open": "xdg-open <file>",
  git: "git log",
  export: "export THEME=dark|light",
  set: "set keys [on|off]",
  cd: "cd [dir]",
  ls: "ls [-la] [dir]",
  tree: "tree [dir]",
};

// `help` prints two columns: content commands on the left, shell utilities on the right.
export const HELP = {
  content: [
    ["whoami", "about me, the short version"],
    ["about", "the longer version (about.txt)"],
    ["ls [-la] [dir]", "list files"],
    ["cd [dir]", "change directory (cd .., cd ~)"],
    ["tree [dir]", "directory tree"],
    ["cat <file…>", "print files (cat resume.md)"],
    ["vim <file>", "open a file in vim (less works too)"],
    ["grep <term>", "search projects"],
    ["xdg-open <file>", "open resume.pdf or a project's links"],
    ["mail", "write me an email"],
    ["git log", "commit activity, last 12 weeks"],
    ["./egg", "cook me an egg (minigame)"],
  ],
  util: [
    ["pwd", "print working directory"],
    ["history", "previous commands"],
    ["export THEME=dark|light", "switch theme"],
    ["set keys on|off", "single-key shortcuts"],
    ["clear", "clear screen (ctrl-l)"],
    ["exit", "back to the gui (ctrl-d)"],
  ],
};

// The command rows: `label` is the button, `cmd` what it types and runs. Folders and files are
// typed from ~, so a button works from any folder. In terminal mode a command also runs when
// its `digit` is pressed on an empty prompt.
const TERM_ROW = [
  { label: "whoami", cmd: "whoami" },
  { label: "cat about.txt", cmd: "cat ~/about.txt" },
  { label: "ls -la", cmd: "ls -la" },
  { label: "tree projects", cmd: "tree ~/projects" },
  { label: "cat experience/*", cmd: "cat ~/experience/*" },
  { label: "cat skills/*", cmd: "cat ~/skills/*" },
  { label: "cat contact.vcf", cmd: "cat ~/contact.vcf" },
  { label: "cat resume.md", cmd: "cat ~/resume.md" },
  { label: "./egg", cmd: "./egg" },
  { label: "help", cmd: "help" },
].map((c, digit) => ({ ...c, digit }));

// `cd` prints nothing by itself, so these list the folder too (as an `ls` item does).
const EMBED_ROW = [
  { label: "ls", cmd: "ls" },
  { label: "cd projects", cmd: "cd ~/projects && ls" },
  { label: "cd experience", cmd: "cd ~/experience && ls" },
  { label: "cd skills", cmd: "cd ~/skills && ls" },
  { label: "whoami", cmd: "whoami" },
  { label: "cat resume.md", cmd: "cat ~/resume.md" },
  { label: "help", cmd: "help" },
];
const UP = { label: "cd ..", cmd: "cd .. && ls" };

/** A shell's command row in the folder `cwd`: its own list, after `cd ..` when not at home. */
export function commandRow(variant, cwd) {
  const row = variant === "term" ? TERM_ROW : EMBED_ROW;
  return cwd.length ? [UP, ...row] : row;
}

export const CMDS = Object.keys(SPEC);

// A prompt as both shells print it (live and in the log): terminal mode names the host.
export const promptText = (variant, cwd) =>
  (variant === "term" ? "danny@portfolio " : "") + cwd + " %";

/**
 * Which line the shell shows the newest command's output from: the echoed command (or, after
 * `clear &&`, the first line) when the whole output is one long text to read from its start,
 * or -1 to follow the prompt as usual. Such a text's first line carries its line count as
 * `readLines`; it must be a type TermLines gives a `data-line`.
 */
export function outputStart(lines) {
  const cmd = lines.findLastIndex((l) => l.t === "cmd"),
    first = cmd + 1;
  return lines[first]?.readLines === lines.length - first ? Math.max(cmd, 0) : -1;
}
