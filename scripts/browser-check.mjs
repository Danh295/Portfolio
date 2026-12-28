// Browser check: drives the built site (out/) in headless Chrome and checks what unit tests
// can't reach: when sections type in, the intro, a smoke run of the main features, and
// reduced motion. Local only (not in pages.yml): it's timing-sensitive and needs Chrome.
//
// Usage: npm run build && npm run check:browser
//   ONLY=smoke               only the cases whose title contains this (no match: exit 2)
//   CHROME=/path/to/chrome   another Chrome/Chromium binary (default: the macOS app, then
//                            google-chrome / chromium on PATH)
//   It refuses to start while another run (or its headless browser) is alive, and warns when
//   the load average is over 5: both make the timing cases fail at random.
//
// No dependencies: a node:http server serves out/ at /Portfolio/ (unknown paths get
// 404.html, like GitHub Pages), and Chrome is driven over the DevTools protocol with
// Node's own WebSocket. Every case runs in a fresh tab, so the intro, sessionStorage and
// the played type-ins start over. Exits 1 on any failed check or console error.

import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { loadavg, tmpdir } from "node:os";
import { inflateSync } from "node:zlib";
import { extname, join } from "node:path";

const OUT = new URL("../out/", import.meta.url).pathname;
const BASE = "/Portfolio/";
const DESKTOP = { width: 1291, height: 808 };
const PHONE = { width: 390, height: 844 };
// Tall enough that skills peeks well over START_PX below experience after a jump to it, so
// "a section peeking below a jump waits" is actually tested (at 808px it peeks only ~72px).
const TALL = { width: 1291, height: 1000 };
// How much of a section must show before a scroll starts it, read from the source (this
// script can't import the app's modules) so the two can't drift apart.
const START_PX = Number(
  readFileSync(new URL("../src/lib/useTextFx.js", import.meta.url), "utf8").match(
    /const START_PX = (\d+);/,
  )?.[1],
);
if (!Number.isFinite(START_PX)) throw new Error("START_PX not found in src/lib/useTextFx.js");
// The keys the cases press: key → [code, windowsVirtualKeyCode].
const KEY = {
  Enter: ["Enter", 13],
  Escape: ["Escape", 27],
  Tab: ["Tab", 9],
  ArrowUp: ["ArrowUp", 38],
  ArrowDown: ["ArrowDown", 40],
  ArrowRight: ["ArrowRight", 39],
  " ": ["Space", 32],
  "`": ["Backquote", 192],
  "?": ["Slash", 191],
  2: ["Digit2", 50],
  3: ["Digit3", 51],
  7: ["Digit7", 55],
  j: ["KeyJ", 74],
  k: ["KeyK", 75],
  t: ["KeyT", 84],
  "+": ["Equal", 187],
  "-": ["Minus", 189],
  0: ["Digit0", 48],
  g: ["KeyG", 71],
  r: ["KeyR", 82],
  h: ["KeyH", 72],
  y: ["KeyY", 89],
  f: ["KeyF", 70],
  i: ["KeyI", 73],
  x: ["KeyX", 88],
};
// Page-side expressions: the nav button whose label includes `label`; the hero's heading
// as typed so far, and in full (its aria-label, src/data/home.js `heading`).
// A shell's scroll box (the nearest scrolling ancestor of its log) inside `root`.
const shellBox = (root) =>
  `(() => { let e = document.querySelector('${root} [role="log"]'); while (e && getComputedStyle(e).overflowY !== "auto") e = e.parentElement; return e; })()`;
const atBottom = (root) =>
  `(() => { const b = ${shellBox(root)}; return Math.round(b.scrollHeight - b.scrollTop - b.clientHeight); })()`;
// The phone menu popup's row whose label is `label`.
const menuRow = (label) =>
  `[...document.querySelectorAll('[role="dialog"] button')].find(b=>b.textContent.trim()==='${label}')`;
// On touch the embedded shell opens without focusing its prompt (no keyboard): a case that types
// on a phone puts focus there first, as a tap on the prompt would.
const EMBED = '[aria-label="embedded shell"]';
const focusEmbed = (tab) => tab.evaluate(`document.querySelector('${EMBED} input').focus()`);
const navButton = (label) =>
  `[...document.querySelectorAll('nav button, nav a')].find(b=>b.textContent.includes('${label}'))`;
const H1_TEXT = `document.querySelector('h1').textContent.trim()`;
const H1_FULL = `document.querySelector('h1').ariaLabel`;

if (!existsSync(join(OUT, "index.html"))) {
  console.error("out/ has no build: run `npm run build` first.");
  process.exit(1);
}

// Two runs at once (or one left behind by a killed agent) share the CPU, and the timing-sensitive
// cases then fail at random: a run overlapping a 2-hour orphan pushed the load to ~14 and failed
// a case that passed alone (2026-11-21). So a run refuses to start beside another one, and warns
// when the machine is already busy.
// (This run's own ancestors, such as npm's `sh -c "node scripts/browser-check.mjs"`, don't count.)
// Only node running the script and the headless browser's profile count: an editor or a pager
// open on the file names it too, and must neither block a run nor be killed by the hint.
const procs = execFileSync("ps", ["-axo", "pid=,ppid=,command="])
  .toString()
  .split("\n")
  .map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/))
  .filter(Boolean)
  .map(([, pid, ppid, cmd]) => ({ pid: Number(pid), ppid: Number(ppid), cmd }));
const mine = new Set();
let up = process.pid;
while (up > 1 && !mine.has(up)) {
  mine.add(up);
  up = procs.find((x) => x.pid === up)?.ppid ?? 0;
}
const others = procs
  .filter((x) => !mine.has(x.pid))
  .filter((x) =>
    /^\S*\bnode\s+(\S+\s+)*\S*scripts\/browser-check\.mjs|--user-data-dir=\S*browser-check-/.test(
      x.cmd,
    ),
  )
  .map((x) => x.pid);
if (others.length) {
  console.error(
    `another browser check is running (pids ${others.join(" ")}): wait for it, or stop it with ` +
      `\`kill ${others.join(" ")}\`, then run again.`,
  );
  process.exit(1);
}
if (loadavg()[0] > 5)
  console.warn(`load average is ${loadavg()[0].toFixed(1)}: timing cases may fail at random.`);

/* ---------- static server ---------- */

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".mjs": "text/javascript", // pdf.js's worker (the resume page); GitHub Pages sends the same
  ".css": "text/css",
  ".json": "application/json",
  ".txt": "text/plain",
  ".xml": "application/xml",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".pdf": "application/pdf",
};
const fileFor = (path) => {
  const rel = decodeURIComponent(path.slice(BASE.length)).replace(/\.\.+/g, "");
  for (const c of [rel, join(rel, "index.html"), rel.replace(/\/$/, "") + ".html"]) {
    const f = join(OUT, c);
    if (existsSync(f) && statSync(f).isFile()) return f;
  }
  return null;
};
const server = createServer((req, res) => {
  const path = new URL(req.url, "http://x").pathname;
  const file = path.startsWith(BASE) ? fileFor(path) : null;
  const body = readFileSync(file ?? join(OUT, "404.html"));
  res.writeHead(file ? 200 : 404, { "content-type": TYPES[extname(file ?? ".html")] ?? "" });
  res.end(body);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const SITE = `http://127.0.0.1:${server.address().port}${BASE}`;

/* ---------- Chrome over the DevTools protocol ---------- */

const findChrome = () => {
  if (process.env.CHROME) return process.env.CHROME;
  for (const mac of [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  ])
    if (existsSync(mac)) return mac;
  for (const name of ["google-chrome", "chromium", "chromium-browser"]) {
    try {
      return execFileSync("which", [name]).toString().trim();
    } catch {
      // not on PATH
    }
  }
  throw new Error("no Chrome found: set CHROME=/path/to/chrome");
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = mkdtempSync(join(tmpdir(), "browser-check-"));
const chrome = spawn(
  findChrome(),
  ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run"],
  { stdio: "ignore" },
);
// A run cut off (Ctrl-C, a kill) must not leave its headless browser behind: orphans pile up
// and make every later run slow and flaky. Its temp profile goes too (best effort: the browser
// may still be closing its files), and the exit status is the shell's 128 + the signal.
process.on("exit", () => {
  chrome.kill();
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {
    // left in the temp dir
  }
});
for (const [sig, code] of [
  ["SIGINT", 130],
  ["SIGTERM", 143],
  ["SIGHUP", 129],
])
  process.on(sig, () => process.exit(code));
let browserWs = null;
for (let i = 0; i < 100 && !browserWs; i++) {
  await sleep(100);
  const portFile = join(profile, "DevToolsActivePort");
  if (existsSync(portFile)) {
    const [port, path] = readFileSync(portFile, "utf8").trim().split("\n");
    if (port && path) browserWs = `ws://127.0.0.1:${port}${path}`;
  }
}
if (!browserWs) throw new Error("Chrome didn't start");
const ws = new WebSocket(browserWs);
await new Promise((r, j) => {
  ws.addEventListener("open", r);
  ws.addEventListener("error", j);
});

let nextId = 0;
const waiting = new Map(),
  listeners = new Set();
ws.addEventListener("message", (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && waiting.has(msg.id)) {
    waiting.get(msg.id)(msg);
    waiting.delete(msg.id);
  } else listeners.forEach((l) => l(msg));
});
const cdp = (method, params = {}, sessionId) =>
  new Promise((resolve) => {
    const id = ++nextId;
    waiting.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });

/** A fresh tab with helpers; `errors` collects exceptions and console errors. */
async function openTab({ width, height, mobile = false, reducedMotion = false }) {
  const { result } = await cdp("Target.createTarget", { url: "about:blank" });
  const targetId = result.targetId;
  const { result: att } = await cdp("Target.attachToTarget", { targetId, flatten: true });
  const sid = att.sessionId;
  const send = (method, params) => cdp(method, params, sid);
  const errors = [];
  let at = null; // the page go() last loaded, without its hash
  const onEvent = (msg) => {
    if (msg.sessionId !== sid) return;
    if (msg.method === "Runtime.exceptionThrown")
      errors.push(msg.params.exceptionDetails.exception?.description?.split("\n")[0]);
    if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error")
      errors.push(msg.params.args.map((a) => a.value ?? a.description).join(" "));
  };
  listeners.add(onEvent);
  await send("Runtime.enable");
  await send("Network.setCacheDisabled", { cacheDisabled: true });
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
  if (mobile)
    await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  if (reducedMotion)
    await send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: "reduce" }],
    });

  const evaluate = async (expression) => {
    const r = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (r.result?.exceptionDetails) {
      const why =
        r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text;
      throw new Error(
        "page script failed: " + expression.slice(0, 60) + " → " + String(why).split("\n")[0],
      );
    }
    return r.result?.result?.value;
  };
  // `modifiers`: the CDP bit mask (1 alt, 2 ctrl, 4 meta, 8 shift).
  const sendKey = (type, key, modifiers = 0) => {
    if (!KEY[key]) throw new Error("no KEY entry for " + JSON.stringify(key));
    const [code, keyCode] = KEY[key];
    return send("Input.dispatchKeyEvent", {
      type,
      key,
      code,
      windowsVirtualKeyCode: keyCode,
      modifiers,
      // Enter carries "\r": without it Chrome doesn't turn the press into a click on a button.
      text:
        type === "keyDown"
          ? key.length === 1
            ? key
            : key === "Enter"
              ? "\r"
              : undefined
          : undefined,
    });
  };
  const tab = {
    errors,
    width,
    height,
    send,
    evaluate,
    // Loads `path` fresh. The same page with another hash would be a hash-only navigation,
    // which keeps the page (its state, its scroll, a running intro): leave it first, so go()
    // always means a new load. `hash` is the in-page navigation, when that is the point.
    go: async (path, wait = 2500) => {
      const url = SITE + path,
        base = url.split("#")[0];
      if (at === base) {
        await send("Page.navigate", { url: "about:blank" });
        await sleep(200);
      }
      at = base;
      await send("Page.navigate", { url });
      await sleep(wait);
    },
    hash: async (path, wait = 1000) => {
      await send("Page.navigate", { url: SITE + path });
      await sleep(wait);
    },
    // Presses `key` (a KEY entry): down, then up. keyDown/keyUp send one half.
    keyDown: (key, modifiers) => sendKey("keyDown", key, modifiers),
    keyUp: (key, modifiers) => sendKey("keyUp", key, modifiers),
    key: async (key, modifiers) => {
      await sendKey("keyDown", key, modifiers);
      await sendKey("keyUp", key, modifiers);
      await sleep(150);
    },
    // A trackpad-like scroll (touch gestures under ~30px get eaten by touch slop).
    gesture: (dy) =>
      send("Input.synthesizeScrollGesture", {
        x: Math.round(width / 2),
        y: Math.round(height / 2),
        yDistance: -dy,
        speed: 1200,
        gestureSourceType: "touch",
        preventFling: true,
      }),
    // Clicks the element `findExpr` finds: its centre, or `fromLeft` px in from its left.
    click: async (findExpr, fromLeft) => {
      const p = await evaluate(
        `(()=>{const e=${findExpr};if(!e)return null;const r=e.getBoundingClientRect();return {x:r.x+(${fromLeft ?? "r.width/2"}),y:r.y+r.height/2}})()`,
      );
      if (!p) return false;
      for (const type of ["mouseMoved", "mousePressed", "mouseReleased"])
        await send("Input.dispatchMouseEvent", {
          type,
          ...p,
          button: "left",
          buttons: type === "mousePressed" ? 1 : 0,
          clickCount: 1,
        });
      return true;
    },
    // A finger tap on the element `findExpr` finds (touch emulation is on for the phone).
    tap: async (findExpr) => {
      const p = await evaluate(
        `(()=>{const e=${findExpr};if(!e)return null;const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`,
      );
      if (!p) return false;
      await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [p] });
      await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      return true;
    },
    typeIn: (n) => evaluate(`document.querySelector('[data-sec="${n}"]').dataset.fx || "started"`),
    top: (n) =>
      evaluate(
        `Math.round(document.querySelector('[data-sec="${n}"]').getBoundingClientRect().top)`,
      ),
    // The band between the nav and the bottom bar, where a jump parks a header, and the
    // offset a scroll needs before a section starts: START_PX, capped at a quarter of the
    // band (that formula is a copy of the one in src/lib/useTextFx.js).
    band: () =>
      evaluate(`(()=>{const cs=getComputedStyle(document.documentElement),
        nav=Math.ceil(parseFloat(cs.getPropertyValue('--nav-h'))||56),
        bar=Math.ceil(parseFloat(cs.getPropertyValue('--bar-h'))||40);
        return {nav,bar,bottom:innerHeight-bar,
          parked:Math.round(parseFloat(getComputedStyle(document.querySelector('[data-sec="1"]')).scrollMarginTop)),
          off:Math.max(0,Math.min(${START_PX},Math.floor((innerHeight-nav-bar)/4)))}})()`),
    // Stamps when (ms since the stamp) and where (frame top) each waiting frame starts.
    watchStarts: () =>
      evaluate(`(()=>{window.__t0=performance.now();window.__at={};
        document.querySelectorAll('[data-sec]').forEach(f=>{if(!f.dataset.fx)return;
          new MutationObserver((m,o)=>{if(!f.dataset.fx){__at[f.dataset.sec]={ms:Math.round(performance.now()-__t0),top:Math.round(f.getBoundingClientRect().top)};o.disconnect()}})
            .observe(f,{attributes:true,attributeFilter:['data-fx']})})})()`),
    startedAt: (n) => evaluate(`window.__at && window.__at['${n}'] || null`),
    close: async () => {
      listeners.delete(onEvent);
      await cdp("Target.closeTarget", { targetId });
    },
  };
  // Put section n's top `px` above the bottom bar, arriving by a real gesture so the page
  // counts it as the visitor's own scroll.
  tab.showTop = async (n, px) => {
    const band = await tab.band();
    await evaluate(
      `scrollTo(0, Math.round(document.querySelector('[data-sec="${n}"]').getBoundingClientRect().top + scrollY - ${band.bottom} + ${px} - 80))`,
    );
    await sleep(300);
    await tab.gesture(80);
    await sleep(900);
  };
  return tab;
}

/* ---------- checks ---------- */

let failed = 0;
const check = (name, ok, detail) => {
  if (!ok) failed++;
  console.log(
    `${ok ? "PASS" : "FAIL"} ${name}${ok || detail === undefined ? "" : "  " + JSON.stringify(detail)}`,
  );
};
const quick = (at) => at !== null && at.ms <= 120;

let ran = 0;
// Well over what any case takes (a full run averages ~10s a case); CASE_LIMIT_MS=1 makes any case
// fail, which is how the limit is tested.
const CASE_LIMIT_MS = Number(process.env.CASE_LIMIT_MS) || 180_000;
async function run(title, view, body) {
  if (process.env.ONLY && !title.includes(process.env.ONLY)) return;
  ran++;
  console.log(`\n${title}`);
  const tab = await openTab(view);
  // One browser profile serves every case and storage is per origin: start each with none, so
  // a preference a case sets (shortcuts off, the egg counter) can't leak into the next. (Only
  // the tab's own session can do this: the browser-level call answers "Internal error".)
  const cleared = await tab.send("Storage.clearDataForOrigin", {
    origin: new URL(SITE).origin,
    storageTypes: "local_storage,session_storage",
  });
  check("storage cleared before the case", !cleared.error, cleared.error);
  // A stalled DevTools call never settles, and the whole run then waits on it for good (one sat
  // 45 minutes on a case that passes alone): past the limit the case fails and the run goes on.
  // It covers the case body only (not openTab or the storage clear), and an abandoned body keeps
  // running on a tab that is then closed, so late output from it can land under the next case.
  let timer;
  const limit = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`no result after ${CASE_LIMIT_MS / 1000}s (a stalled call?)`)),
      CASE_LIMIT_MS,
    );
  });
  try {
    await Promise.race([body(tab), limit]);
  } catch (e) {
    check("ran without error", false, String(e));
  }
  clearTimeout(timer);
  check("no console errors", tab.errors.length === 0, tab.errors.slice(0, 3));
  await tab.close();
}

await run("type-in on scroll (1291×808)", DESKTOP, async (tab) => {
  await tab.go("#home");
  const band = await tab.band();
  await tab.showTop(1, band.off - 50);
  const before = await tab.typeIn(1);
  await tab.gesture(100);
  await sleep(900);
  check(
    `projects waits under ${band.off}px shown, then types in past it`,
    before === "pending" && (await tab.typeIn(1)) === "started",
    { before },
  );
  await tab.showTop(3, band.off - 50);
  const skills = await tab.typeIn(3);
  await tab.gesture(100);
  await sleep(900);
  check(
    "skills waits, then types in",
    skills === "pending" && (await tab.typeIn(3)) === "started",
    {
      skills,
    },
  );
});

await run("type-in scrolling up (1291×808)", DESKTOP, async (tab) => {
  await tab.go("#skills");
  const band = await tab.band();
  const bottom = () =>
    tab.evaluate(
      `Math.round(document.querySelector('[data-sec="2"]').getBoundingClientRect().bottom)`,
    );
  // Its bottom 80px short of (off - 50) below the nav; the gesture up adds the 80.
  await tab.evaluate(`scrollTo(0, scrollY + ${await bottom()} - ${band.nav + band.off - 50 - 80})`);
  await sleep(300);
  await tab.gesture(-80);
  await sleep(900);
  const before = await tab.typeIn(2);
  await tab.gesture(-100);
  await sleep(900);
  check(
    "experience waits until its bottom clears the nav by the offset",
    before === "pending" && (await tab.typeIn(2)) === "started",
    { before },
  );
});

await run("type-in after skipping the intro (1291×808)", DESKTOP, async (tab) => {
  await tab.go("", 1200);
  await tab.key("Enter");
  await sleep(1200);
  const band = await tab.band();
  await tab.showTop(1, band.off + 60);
  check(
    "keyboard mode from the skip doesn't stop a scroll's type-in",
    (await tab.typeIn(1)) === "started",
  );
});

await run("type-in on Space (1291×808)", DESKTOP, async (tab) => {
  await tab.go("#home");
  await tab.key(" ");
  await sleep(1000);
  check("Space scrolls projects in and it types in", (await tab.typeIn(1)) === "started");
});

await run("type-in on a nav click (1291×808)", DESKTOP, async (tab) => {
  await tab.go("#home");
  await tab.watchStarts();
  const clicked = await tab.click(navButton("skills"));
  await sleep(1800);
  check("skills (the target) types in", clicked && (await tab.startedAt(3)) !== null);
  check(
    "projects and experience (flown past) wait",
    (await tab.typeIn(1)) === "pending" && (await tab.typeIn(2)) === "pending",
  );
  await tab.gesture(-400);
  await sleep(900);
  check("scrolling back up types experience in", (await tab.typeIn(2)) === "started");
});

const keyboardJumps = async (tab) => {
  await tab.go("#home");
  await tab.key("j");
  await tab.key("j");
  await tab.watchStarts();
  await tab.key("j");
  await sleep(1200);
  check(
    "j onto projects types it in right away",
    quick(await tab.startedAt(1)),
    await tab.startedAt(1),
  );
  await tab.watchStarts();
  await tab.key("2");
  await sleep(1500);
  check("2 types experience in right away", quick(await tab.startedAt(2)), await tab.startedAt(2));
  check("skills peeking below experience waits", (await tab.typeIn(3)) === "pending");
  for (let i = 0; i < 5; i++) {
    await tab.key("j");
    await sleep(150);
  }
  await sleep(900);
  check("j down every role: skills still waits", (await tab.typeIn(3)) === "pending");
  await tab.watchStarts();
  await tab.key("j");
  await sleep(1200);
  check(
    "j onto skills types it in right away",
    quick(await tab.startedAt(3)),
    await tab.startedAt(3),
  );
};
await run("type-in on keyboard jumps (1291×808)", DESKTOP, keyboardJumps);
await run("type-in on keyboard jumps (1291×1000)", TALL, keyboardJumps);

await run("type-in on focus (1291×808)", DESKTOP, async (tab) => {
  await tab.go("#home");
  let sec = "-";
  for (let i = 0; i < 40 && sec !== "1"; i++) {
    await tab.key("Tab");
    sec = await tab.evaluate(
      `(document.activeElement.closest('[data-sec]') || {}).dataset?.sec ?? "-"`,
    );
  }
  await sleep(300);
  check(
    "Tab into a project row types projects in",
    sec === "1" && (await tab.typeIn(1)) === "started",
    {
      sec,
    },
  );
});

// A tab of its own: a second go("#home") in the same tab only changes the hash, so the page
// (and what has already typed in) wouldn't start over.
await run("type-in on the shell's cd (1291×808)", DESKTOP, async (tab) => {
  await tab.go("#home");
  await tab.watchStarts();
  await tab.key("`");
  await sleep(500);
  await tab.send("Input.insertText", { text: "cd experience" });
  await tab.key("Enter");
  await sleep(1800);
  check(
    "the shell's cd types experience in, projects (flown past) waits",
    (await tab.startedAt(2)) !== null && (await tab.typeIn(1)) === "pending",
  );
});

await run("type-in under a wrapped nav (resized to 400px)", DESKTOP, async (tab) => {
  await tab.go("#home");
  await tab.send("Emulation.setDeviceMetricsOverride", {
    width: 400,
    height: DESKTOP.height,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await sleep(800);
  // Hints show here (a desktop window), so the one-row nav still wraps; the band must
  // follow the measured height, not the phone's 45px.
  const navH = await tab.evaluate(`document.querySelector("nav").getBoundingClientRect().height`);
  check("the nav wraps at 400px with hints", navH > 46, { navH });
  await tab.showTop(3, -10);
  check("skills still under the taller nav waits", (await tab.typeIn(3)) === "pending", {
    top: await tab.top(3),
  });
});

await run("phone (390×844, touch)", { ...PHONE, mobile: true }, async (tab) => {
  await tab.go("#home");
  const hero = () =>
    tab.evaluate(
      `Math.round(document.querySelector('[data-sec="0"]').getBoundingClientRect().height)`,
    );
  const h0 = await hero();
  const band = await tab.band();
  const tapped = await tab.tap(navButton("skills"));
  await sleep(2000);
  check("the nav button takes a tap", tapped && (await tab.top(3)) < band.parked + 200);
  check("the hero keeps its height when the selection leaves it", (await hero()) === h0, {
    before: h0,
    after: await hero(),
  });
  const top = await tab.top(3);
  check(
    "a nav tap parks skills under the nav and types it in",
    Math.abs(top - band.parked) <= 3 && (await tab.typeIn(3)) === "started",
    { top, parked: band.parked },
  );
});

// The phone's bars: one row each, and the menu holds terminal / theme / keys.
const CHROME_H = `(() => {
  const h = (q) => Math.round(document.querySelector(q).getBoundingClientRect().height);
  return { nav: h("nav"), bar: h("footer"), overflow: document.documentElement.scrollWidth - innerWidth };
})()`;
for (const size of [
  { width: 390, height: 844 },
  { width: 360, height: 740 },
  { width: 320, height: 640 },
]) {
  await run(
    `phone bars (${size.width}×${size.height}, touch)`,
    { ...size, mobile: true },
    async (tab) => {
      await tab.go("#home");
      const c = await tab.evaluate(CHROME_H);
      check("no sideways scroll", c.overflow === 0, c);
      // 320 is too narrow for the nav's four links and the menu: it may wrap to two rows.
      const max = size.width >= 360 ? 48 : 90;
      check("nav is one row (~44px)", c.nav <= max, c);
      check("bottom bar is one row (~44px)", c.bar <= 48, c);
      // The nav's five items are spread across the row like the bottom bar's four links: the gaps
      // between them are even (they were ~8px between the section links and all the spare room
      // before the menu button).
      if (size.width >= 360) {
        const gaps = await tab.evaluate(`(() => {
          const items = [...document.querySelectorAll("nav button, nav a")].filter((b) => b.getClientRects().length > 0);
          const box = items.map((b) => b.getBoundingClientRect());
          const gaps = box.slice(1).map((b, i) => Math.round(b.left - box[i].right));
          return { n: items.length, gaps };
        })()`);
        check(
          "the nav's items are evenly spread (" + gaps.gaps.join(", ") + "px apart)",
          gaps.n === 5 && Math.max(...gaps.gaps) - Math.min(...gaps.gaps) <= 2,
          gaps,
        );
      }
      const inset = await tab.evaluate(`(() => {
        const pad = (q) => getComputedStyle(document.querySelector(q)).paddingLeft;
        return { nav: pad("nav > div"), bar: pad("footer > div") };
      })()`);
      check("the nav and the bottom bar have the same side inset", inset.nav === inset.bar, inset);
      // The hero: the heading stays on one line, and (on a tall enough screen) the egg
      // panel's title peeks in above the bottom bar, so the first screen doesn't look done.
      const hero = await tab.evaluate(`(() => {
        const h = document.querySelector("h1"),
          fs = parseFloat(getComputedStyle(h).fontSize);
        let egg = document.querySelector("[data-egg]");
        while (egg && getComputedStyle(egg).containerType !== "inline-size") egg = egg.parentElement;
        const bar = document.querySelector("footer").getBoundingClientRect().top;
        const cs = getComputedStyle(h),
          box = h.getBoundingClientRect().height - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
        return { lines: Math.round(box / (fs * 1.05)), fs, peek: Math.round(bar - egg.getBoundingClientRect().top) };
      })()`);
      check("the heading is one line", hero.lines === 1, hero);
      if (size.height >= 800)
        check("the egg panel's title peeks in above the bar", hero.peek >= 60, hero);
      await tab.tap(navButton("menu"));
      await sleep(300);
      const rows = await tab.evaluate(
        `[...document.querySelectorAll('[role="dialog"] button')].map((b) => b.textContent.trim()).join()`,
      );
      check("the menu lists terminal, theme and keys", /terminal,(light|dark),keys/.test(rows), {
        rows,
      });
      await tab.tap(menuRow("keys"));
      await sleep(300);
      check(
        "keys swaps the menu for the keys popup",
        await tab.evaluate(
          `document.querySelectorAll('[role="dialog"]').length === 1 && document.querySelector('[role="dialog"]').textContent.includes("single-key shortcuts")`,
        ),
      );
    },
  );
}

// Project pages and the folder list on a phone: the buttons above a project share one row
// and are 44px tall, the folder rows are at least 28px (WCAG 2.5.8 spacing needs 24px).
await run(
  "phone project page and folder rows (390×844, touch)",
  { ...PHONE, mobile: true },
  async (tab) => {
    await tab.go("projects/ai-room-editor/");
    const r = await tab.evaluate(`(() => {
      const row = [...document.querySelectorAll("button, a")].filter((b) =>
        /cd \\.\\.|previous project|next project/.test(b.innerText + " " + b.ariaLabel));
      const box = row.map((b) => b.getBoundingClientRect());
      return {
        n: row.length,
        tops: box.map((x) => Math.round(x.top)),
        heights: box.map((x) => Math.round(x.height)),
        text: row.map((b) => b.innerText.trim()),
      };
    })()`);
    check("cd .., previous and next are three controls", r.n === 3, r);
    check("they share one row", Math.max(...r.tops) - Math.min(...r.tops) <= 2, r);
    check(
      "each is 44px tall",
      r.heights.every((h) => h >= 44),
      r,
    );
    check(
      "the project names are hidden",
      r.text.every((x) => x === "← cd .." || x === "←" || x === "→"),
      r,
    );
    await tab.go("#projects");
    const rows = await tab.evaluate(
      `[...document.querySelectorAll('[aria-label="project folders"] button')].map((b) => Math.round(b.getBoundingClientRect().height))`,
    );
    check("the folder rows are 28px or more", rows.length > 0 && rows.every((h) => h >= 28), {
      rows,
    });
  },
);

// The egg on a phone (CONTEXT.md "held"): the panel is exactly the band between the bars, so a
// whole round can be seen and played, and starting scrolls it into place just under the nav.
const EGG_POT = `document.querySelector('[data-sec="0"] pre[role="img"]')`;
// The hero's egg panel: the pot's nearest ancestor that is a size container.
const EGG_PANEL = `(() => { let e = ${EGG_POT}; while (e && getComputedStyle(e).containerType !== "inline-size") e = e.parentElement; return e; })()`;
const PANEL_RECT = `(() => { const r = ${EGG_PANEL}.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), h: Math.round(r.height) }; })()`;
for (const size of [
  { width: 390, height: 844 },
  { width: 375, height: 667 },
  { width: 320, height: 568 },
]) {
  await run(
    `phone egg fits the band between the bars (${size.width}×${size.height}, touch)`,
    { ...size, mobile: true },
    async (tab) => {
      await tab.go("#home");
      const band = await tab.band();
      const before = await tab.evaluate(PANEL_RECT);
      const want = size.height - band.nav - band.bar;
      check(
        "the egg panel is as tall as the band between the bars",
        Math.abs(before.h - want) <= 1,
        { before, want },
      );
      await tab.evaluate(
        `document.querySelector("[data-egg]").scrollIntoView({ block: "center" })`,
      );
      await sleep(400);
      await tab.tap(`document.querySelector("[data-egg]")`);
      await sleep(1500);
      const p = await tab.evaluate(PANEL_RECT);
      check(
        "starting scrolls the panel's top to just under the nav",
        Math.abs(p.top - band.nav) <= 1,
        {
          p,
          nav: band.nav,
        },
      );
      check(
        "the whole panel is between the bars",
        p.top >= band.nav - 1 && p.bottom <= band.bottom + 1,
        {
          p,
          band,
        },
      );
      check("the panel keeps its height once started", Math.abs(p.h - before.h) <= 1, {
        p,
        before,
      });
    },
  );
}

// Held (CONTEXT.md): a tap in the egg frame hands the pot one finger. Its drags turn the egg
// and don't scroll the page (touch-action: pinch-zoom, so a pinch still zooms); everything
// else on the page still scrolls, so there's no trap. A tap outside, the round ending or
// leaving the gui lets go.
await run(
  "phone egg: a held pot takes one finger (390×844, touch)",
  { ...PHONE, mobile: true },
  async (tab) => {
    await tab.go("#home");
    const NAV = `parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--nav-h"))`;
    const panelUnderNav = async () => {
      await tab.evaluate(
        `scrollTo(0, ${EGG_PANEL}.getBoundingClientRect().top + scrollY - ${NAV})`,
      );
      await sleep(500);
    };
    const pan = () => tab.evaluate(`getComputedStyle(${EGG_POT}).touchAction`);
    const held = () => tab.evaluate(`${EGG_PANEL}.hasAttribute("data-held")`);
    // Where a finger lands on `find`'s element: its middle, or (`corner`) near its top left,
    // clear of the start button that sits over the pot's middle.
    const where = (find, corner) =>
      tab.evaluate(
        `(() => { const r = (${find}).getBoundingClientRect(); return ${
          corner
            ? "{ x: Math.round(r.x + 20), y: Math.round(r.y + 20) }"
            : "{ x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }"
        }; })()`,
      );
    const tapPot = async () => {
      const p = await where(EGG_POT, true);
      await tab.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [p] });
      await tab.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await sleep(200);
    };
    // A finger drag up from `find`'s element; how far the page scrolled.
    const drag = async (find, corner) => {
      const p = await where(find, corner);
      const y0 = await tab.evaluate(`scrollY`);
      await tab.send("Input.synthesizeScrollGesture", {
        ...p,
        yDistance: -150,
        speed: 800,
        gestureSourceType: "touch",
        preventFling: true,
      });
      await sleep(600);
      return (await tab.evaluate(`scrollY`)) - y0;
    };
    await panelUnderNav();
    check("an untouched pot lets the page scroll (pan-y)", (await pan()) === "pan-y", {
      pan: await pan(),
    });
    check("and isn't held", !(await held()));
    check("a drag on it scrolls the page", (await drag(EGG_POT, true)) > 20);
    // Only a completed tap holds: a swipe that starts on the pot (the pot fills most of a
    // phone's screen) is scrolling the page, and must not leave the next swipe turning the egg.
    check("and a swipe that scrolls the page doesn't hold it", !(await held()), {
      held: await held(),
      pan: await pan(),
    });
    await panelUnderNav();
    await tapPot();
    check("a tap in the frame holds it", (await held()) && (await pan()) === "pinch-zoom", {
      held: await held(),
      pan: await pan(),
    });
    check("a held pot's drag leaves the page where it is", (await drag(EGG_POT, true)) === 0);
    await panelUnderNav();
    check(
      "the egg's header still scrolls the page while held",
      (await drag(`${EGG_PANEL}.firstElementChild`)) > 20,
    );
    // A tap outside the frame (the hero's heading) lets go.
    await tab.evaluate(`scrollTo(0, 0)`);
    await sleep(400);
    await tab.tap(`document.querySelector('[data-sec="0"] h1')`);
    await sleep(200);
    check("a tap outside the frame lets go", !(await held()) && (await pan()) === "pan-y", {
      held: await held(),
      pan: await pan(),
    });
    // Play a round: the start tap holds; the result lets go.
    await tab.evaluate(`document.querySelector("[data-egg]").scrollIntoView({ block: "center" })`);
    await sleep(400);
    await tab.tap(`document.querySelector("[data-egg]")`);
    await sleep(600);
    await tab.tap(`document.querySelector('[role="dialog"][aria-label="how to play"]')`);
    check("tapping the start box holds the frame", await held());
    const text = () => tab.evaluate(`document.querySelector("[data-egg]")?.innerText ?? ""`);
    const until = async (re, ms) => {
      for (let t = 0; t < ms && !re.test(await text()); t += 500) await sleep(500);
      return re.test(await text());
    };
    check("the round reaches the pull button", await until(/pull them out/, 12000));
    // Pulling the eggs is timing-critical: the press must not move the page (only starting parks).
    await tab.evaluate(`scrollBy(0, 30)`);
    await sleep(300);
    const yBeforePull = await tab.evaluate(`scrollY`);
    await tab.tap(`document.querySelector("[data-egg]")`);
    await sleep(500);
    check(
      "pulling the eggs doesn't move the page",
      Math.abs((await tab.evaluate(`scrollY`)) - yBeforePull) <= 2,
      {
        before: yBeforePull,
        after: await tab.evaluate(`scrollY`),
      },
    );
    check("and the result", await until(/play again/, 30000));
    check("the round ending lets go", !(await held()) && (await pan()) === "pan-y", {
      held: await held(),
      pan: await pan(),
    });
    // A tap holds it again, to turn the finished egg; leaving the gui lets go.
    await panelUnderNav();
    await tapPot();
    check("a tap on the result holds it again", await held());
    // Any tap outside lets go, so leaving is tried by keyboard only: the embedded shell
    // (`), terminal mode (./app --mode terminal), and back (exit).
    await tab.key("`");
    await sleep(400);
    await focusEmbed(tab);
    await tab.send("Input.insertText", { text: "./app --mode terminal" });
    await tab.key("Enter");
    await sleep(1500);
    await tab.send("Input.insertText", { text: "exit" });
    await tab.key("Enter");
    await sleep(1500);
    check(
      "leaving the gui for terminal mode and coming back lets go",
      !(await held()) && (await pan()) === "pan-y",
      { held: await held(), pan: await pan() },
    );
  },
);

// `./egg` in the embedded shell closes it and takes the visitor to the egg: on a phone that is
// the panel under the nav (the hero's top has only the intro), on a desktop the top of the page.
const EMBED_RUN = async (tab, cmd) => {
  await tab.key("`");
  await sleep(500);
  await focusEmbed(tab);
  await tab.send("Input.insertText", { text: cmd });
  await tab.key("Enter");
  await sleep(1800);
};
const EMBED_EGG = (tab) => EMBED_RUN(tab, "./egg");
await run(
  "embedded ./egg lands on the egg panel (390×844, touch)",
  { ...PHONE, mobile: true },
  async (tab) => {
    await tab.go("#home");
    const band = await tab.band();
    await EMBED_EGG(tab);
    const p = await tab.evaluate(PANEL_RECT);
    check("the panel's top is just under the nav", Math.abs(p.top - band.nav) <= 1, {
      p,
      nav: band.nav,
    });
    check("and the whole panel is between the bars", p.bottom <= band.bottom + 1, { p, band });
    check(
      "the shell is closed",
      await tab.evaluate(`!document.querySelector('[aria-label="embedded shell"]')`),
    );
  },
);
await run(
  "embedded ./egg from a project page lands on the egg panel (390×844, touch)",
  { ...PHONE, mobile: true },
  async (tab) => {
    await tab.go("projects/ai-room-editor/");
    const nav = await tab.evaluate(
      `Math.ceil(parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--nav-h")))`,
    );
    await EMBED_EGG(tab);
    check(
      "the project page is left",
      await tab.evaluate(`!!document.querySelector('[data-sec="0"]')`),
    );
    const p = await tab.evaluate(PANEL_RECT);
    check("the panel's top is just under the nav", Math.abs(p.top - nav) <= 1, { p, nav });
  },
);
// The hero's layout can still settle for a moment after the page lands (fonts, hydration; a
// heavy machine made it up to 40px): the parked panel follows it instead of being left off by
// the difference. Made certain here: 40px sit above the panel while ./egg lands and are taken
// away a moment later.
await run(
  "the parked egg panel follows a layout that settles (390×844, touch)",
  { ...PHONE, mobile: true },
  async (tab) => {
    await tab.go("projects/ai-room-editor/");
    const nav = await tab.evaluate(
      `Math.ceil(parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--nav-h")))`,
    );
    // The hero doesn't exist on a project page: add the extra 40px when it comes back.
    await tab.evaluate(
      `new MutationObserver((m, o) => { const h = document.querySelector('[data-sec="0"]'); if (h) { h.style.paddingTop = "40px"; o.disconnect(); } }).observe(document.body, { childList: true, subtree: true })`,
    );
    await tab.key("`");
    await sleep(500);
    await focusEmbed(tab);
    await tab.send("Input.insertText", { text: "./egg" });
    await tab.key("Enter");
    await sleep(700);
    await tab.evaluate(`document.querySelector('[data-sec="0"]').style.paddingTop = ""`);
    await sleep(600);
    const p = await tab.evaluate(PANEL_RECT);
    check("the panel's top is still just under the nav", Math.abs(p.top - nav) <= 1, { p, nav });
  },
);
// Nothing asked for the egg here: going home from a project page just after it loaded lands at
// the top of the hero (a "not asked" flag of 0 once counted as asked for the first 2s of a load).
await run(
  "going home from a freshly loaded project page lands at the top (390×844, touch)",
  { ...PHONE, mobile: true },
  async (tab) => {
    await tab.go("projects/ai-room-editor/", 300);
    await tab.tap(navButton("~/danny"));
    await sleep(1500);
    check("the page is at the top, not parked on the egg", (await tab.evaluate(`scrollY`)) <= 2, {
      y: await tab.evaluate(`scrollY`),
    });
  },
);
// The keyboard path starts the egg too (a narrow window or an iPad with a keyboard): Enter on the
// selected egg parks the panel just like the tap.
// With motion allowed the park is a smooth scroll; the re-park that follows it (for a layout
// that settles) must not cancel it by jumping to the target on the next frame.
await run(
  "starting scrolls the panel smoothly (390×844, touch)",
  { ...PHONE, mobile: true },
  async (tab) => {
    await tab.go("#home");
    const nav = await tab.evaluate(
      `Math.ceil(parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--nav-h")))`,
    );
    // 200px short of the parked position, with the start box still on screen.
    await tab.evaluate(
      `scrollTo(0, Math.round(${EGG_PANEL}.getBoundingClientRect().top + scrollY - ${nav} - 200))`,
    );
    await sleep(500);
    const y0 = await tab.evaluate(`scrollY`);
    await tab.tap(`document.querySelector("[data-egg]")`);
    await sleep(80);
    const y1 = await tab.evaluate(`scrollY`);
    await sleep(1500);
    const y2 = await tab.evaluate(`scrollY`);
    check("it scrolls to the parked position", y2 - y0 >= 150, { y0, y2 });
    check("and was still on its way 80ms in (not jumped)", y1 < y2 - 10, { y0, y1, y2 });
  },
);
await run(
  "keyboard Enter on the selected egg parks the panel (390×844, touch)",
  { ...PHONE, mobile: true },
  async (tab) => {
    await tab.go("#home");
    const band = await tab.band();
    await tab.key("j");
    await tab.key("j");
    await tab.evaluate(`scrollTo(0, 0)`);
    await sleep(500);
    await tab.key("Enter");
    await sleep(1500);
    const p = await tab.evaluate(PANEL_RECT);
    check("the panel's top is just under the nav", Math.abs(p.top - band.nav) <= 1, {
      p,
      nav: band.nav,
    });
  },
);
// With the keyboard up the embedded shell locks the page (html.locked: body fixed), which used to
// throw the scroll position away (the document is one screen tall while locked): `./egg` then
// scrolled from the top of the page, and `cd` computed its target from the locked page and went
// nowhere. A headless browser has no keyboard, so the visual viewport is shrunk by hand and its
// resize fired, which drives the real lock.
const KEYBOARD = (tab, height, shrinkInner = false) =>
  tab.evaluate(`(() => {
    const vv = visualViewport;
    ${height ? `Object.defineProperty(vv, "height", { get: () => ${height}, configurable: true });` : `delete vv.height;`}
    // iOS also shrinks the layout viewport itself once the keyboard is fully up.
    ${shrinkInner ? (height ? `Object.defineProperty(window, "innerHeight", { get: () => ${height}, configurable: true });` : `delete window.innerHeight;`) : ""}
    vv.dispatchEvent(new Event("resize"));
  })()`);
const LOCKED = `document.documentElement.classList.contains("locked")`;
// Opens the embedded shell with the keyboard "up", runs `cmd` on its prompt.
const RUN_WITH_KEYBOARD = async (tab, cmd) => {
  await tab.key("`");
  await sleep(500);
  await focusEmbed(tab);
  await KEYBOARD(tab, 508);
  await sleep(300);
  await tab.send("Input.insertText", { text: cmd });
  await tab.evaluate(
    `document.querySelector('[aria-label="embedded shell"] input').dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))`,
  );
};
await run(
  "embedded cd with the keyboard up moves the page underneath at once (390×844, touch)",
  { ...PHONE, mobile: true },
  async (tab) => {
    await tab.go("#home");
    const band = await tab.band();
    await tab.evaluate(`scrollTo(0, 620)`);
    await sleep(400);
    await RUN_WITH_KEYBOARD(tab, "cd projects");
    await sleep(700);
    check("the page is locked while the keyboard is up", await tab.evaluate(LOCKED));
    check(
      "the shell is still open",
      await tab.evaluate(`!!document.querySelector('[aria-label="embedded shell"]')`),
    );
    // Behind the open shell the page is already at the section: its top sits where a jump
    // parks it (the locked page is shifted, not scrolled, so its rect is what is on screen).
    const behind = await tab.top(1);
    check("projects is already parked behind the shell", Math.abs(behind - band.parked) <= 3, {
      behind,
      parked: band.parked,
    });
    // Close the shell and let the keyboard go: the page stays there.
    await KEYBOARD(tab, 0);
    await tab.evaluate(`document.activeElement.blur()`);
    await tab.key("Escape");
    await sleep(1500);
    check("the page is unlocked again", !(await tab.evaluate(LOCKED)));
    const top = await tab.top(1);
    check("and projects is still parked under the nav", Math.abs(top - band.parked) <= 3, {
      top,
      parked: band.parked,
    });
  },
);
// The last section is where the page's end clamps a jump. With the keyboard up (and iOS's
// layout viewport shrunk with it) the shell's `cd skills` must land where an unlocked jump
// would, both behind the open shell and after it closes: the furthest the page can scroll is
// measured on the unlocked page first.
await run(
  "embedded cd to the last section clamps like an unlocked jump (390×844, touch)",
  { ...PHONE, mobile: true },
  async (tab) => {
    await tab.go("#home");
    const want = await tab.evaluate(`(() => {
      const el = document.querySelector('[data-sec="3"]');
      const margin = parseFloat(getComputedStyle(el).scrollMarginTop);
      const doc = el.getBoundingClientRect().top + scrollY;
      const y = Math.min(document.documentElement.scrollHeight - innerHeight, doc - margin);
      return { y: Math.round(y), top: Math.round(doc - y) };
    })()`);
    await tab.key("`");
    await sleep(500);
    await focusEmbed(tab);
    await KEYBOARD(tab, 508, true);
    await sleep(300);
    await tab.send("Input.insertText", { text: "cd skills" });
    await tab.evaluate(
      `document.querySelector('[aria-label="embedded shell"] input').dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))`,
    );
    await sleep(700);
    const behind = await tab.top(3);
    check(
      "behind the open shell the last section is where an unlocked jump puts it",
      Math.abs(behind - want.top) <= 2,
      { behind, want },
    );
    await KEYBOARD(tab, 0, true);
    await tab.evaluate(`document.activeElement.blur()`);
    await tab.key("Escape");
    await sleep(1500);
    const y = await tab.evaluate(`scrollY`);
    check("and so is the page once the shell closes", Math.abs(y - want.y) <= 2, { y, want });
  },
);
await run(
  "embedded ./egg with the keyboard up scrolls from where the page is (390×844, touch)",
  { ...PHONE, mobile: true },
  async (tab) => {
    await tab.go("#home");
    await tab.evaluate(
      `scrollTo(0, Math.round(${EGG_PANEL}.getBoundingClientRect().top + scrollY - parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--nav-h"))))`,
    );
    await sleep(500);
    const y0 = await tab.evaluate(`scrollY`);
    await RUN_WITH_KEYBOARD(tab, "./egg");
    // Once the page is unlocked, it is where it was: never back at the top on the way.
    await tab.evaluate(
      `(async () => { for (let t = 0; t < 3000 && ${LOCKED}; t += 50) await new Promise((r) => setTimeout(r, 50)); })()`,
    );
    const ys = await tab.evaluate(
      `(async () => { const out = []; for (let t = 0; t < 1500; t += 40) { out.push(Math.round(scrollY)); await new Promise((r) => setTimeout(r, 40)); } return out; })()`,
    );
    check("the page never goes back to the top", Math.min(...ys) >= y0 - 5, {
      y0,
      min: Math.min(...ys),
      max: Math.max(...ys),
    });
  },
);
await run(
  "embedded cd ~ goes to the top of the hero, not the egg (390×844, touch)",
  { ...PHONE, mobile: true },
  async (tab) => {
    await tab.go("#home");
    await tab.evaluate(`scrollTo(0, 1200)`);
    await sleep(400);
    await EMBED_RUN(tab, "cd ~");
    check("the page is at the top", (await tab.evaluate(`scrollY`)) <= 2, {
      y: await tab.evaluate(`scrollY`),
    });
  },
);
// A narrow window that is short too (a desktop browser squeezed below the phone layout's 600px)
// must not squash the egg panel: it keeps room for its header, pot and footer.
await run(
  "the egg panel keeps a usable height in a short narrow window (580×300)",
  { width: 580, height: 300 },
  async (tab) => {
    await tab.go("#home");
    const h = await tab.evaluate(`Math.round(${EGG_PANEL}.getBoundingClientRect().height)`);
    check("the panel is at least 360px tall", h >= 360, { h });
  },
);
await run(
  "embedded ./egg goes to the top of the page on a desktop (1291×808)",
  DESKTOP,
  async (tab) => {
    await tab.go("#home");
    await tab.evaluate(`scrollTo(0, 900)`);
    await sleep(400);
    await EMBED_EGG(tab);
    check("the page is at the top", (await tab.evaluate(`scrollY`)) <= 2, {
      y: await tab.evaluate(`scrollY`),
    });
  },
);

// ./egg in terminal mode on a phone (CONTEXT.md "held"): the same as the gui. Row buttons and
// ./egg keep the keyboard away (the buttons play, the prompt is hidden), the egg block fills the
// visible output area exactly and keeps itself aligned to it through a keyboard closing, the
// status text wraps instead of running off the screen, a tap on the pot only holds it, the
// stages are played with buttons, and `quit` brings the prompt back.
const TERM = '[data-mode="term"]';
const T_POT = `document.querySelector('${TERM} pre[aria-label="ascii egg minigame"]')`;
const T_BTN = (label) =>
  `[...document.querySelectorAll('${TERM} button')].find((b) => b.textContent.trim() === '${label}')`;
// The egg block is the pot's nearest ancestor with a --s style (the pot's scale).
const TERM_STATE = `(() => {
  const body = ${shellBox(TERM)};
  const pot = ${T_POT};
  let blk = pot; while (blk && !blk.style.getPropertyValue("--s")) blk = blk.parentElement;
  const bb = body.getBoundingClientRect(), eb = blk && blk.getBoundingClientRect();
  return {
    active: document.activeElement?.tagName,
    top: eb && Math.round(eb.top - bb.top),
    bottom: eb && Math.round(bb.bottom - eb.bottom),
    // What sits under the block when the output is pinned to its bottom: the log's row gap and
    // the area's bottom padding (the block stops above them, so that pin leaves it in place).
    slack: Math.round(
      (parseFloat(getComputedStyle(body.firstElementChild).rowGap) || 0) +
        parseFloat(getComputedStyle(body).paddingBottom),
    ),
    over: body.scrollWidth - body.clientWidth,
    held: !!blk && blk.hasAttribute("data-held"),
    pan: pot && getComputedStyle(pot).touchAction,
    tail: body.innerText.slice(-100),
  };
})()`;
const TERM_TEXT = `${shellBox(TERM)}.innerText`;
const openTerm = async (tab) => {
  // The log isn't mounted yet at first: read it as empty then, not as a TypeError.
  const termText = `(${shellBox(TERM)})?.innerText ?? ""`;
  await tab.go("#home");
  await tab.evaluate(`sessionStorage.setItem("danny-mode", "term")`);
  await tab.send("Page.reload");
  await sleep(2500);
  // The boot intro (a deep link doesn't skip it after a reload) takes every key while it plays,
  // and terminal mode types a couple of commands itself at load: keys wait for both.
  const ready = await tab.evaluate(
    `(async () => { for (let t = 0; t < 12000; t += 250) { const intro = document.documentElement.classList.contains("boot-intro") || document.documentElement.dataset.loading; if (!intro && /try: tree projects/.test(${termText})) return true; await new Promise((r) => setTimeout(r, 250)); } return false; })()`,
  );
  // Fail here, not in the cases after it: a key sent while the intro still plays is swallowed.
  if (!ready) {
    const why = await tab.evaluate(
      `JSON.stringify({ loading: document.documentElement.dataset.loading ?? null, bootIntro: document.documentElement.classList.contains("boot-intro"), tail: ${termText}.slice(-80) })`,
    );
    throw new Error(`terminal not ready after 12s: ${why}`);
  }
  await sleep(600);
};
// `keyboard`: pretend the on-screen keyboard is up (a headless browser has none): the page
// marks the frame `data-kb` for it, and that is what tells it to put the keyboard away.
const typeEgg = async (tab, keyboard = false) => {
  await tab.evaluate(`document.querySelector('${TERM} input').focus()`);
  await tab.send("Input.insertText", { text: "./egg" });
  if (keyboard) await tab.evaluate(`document.querySelector('${TERM} > div').dataset.kb = ""`);
  // A synthetic Enter on the prompt: a real key press sent first thing in a fresh tab can be
  // dropped by the headless browser (no page focus yet), which says nothing about the page.
  await tab.evaluate(
    `document.querySelector('${TERM} input').dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))`,
  );
  await sleep(900);
};
const aligned = (st) =>
  st.top !== null &&
  st.bottom !== null &&
  Math.abs(st.top) <= 1 &&
  Math.abs(st.bottom - st.slack) <= 2;
await run("terminal: Enter right after typing runs the command", DESKTOP, async (tab) => {
  await openTerm(tab);
  await tab.evaluate(`document.querySelector('${TERM} input').focus()`);
  // No wait between the text and the Enter: the Enter must act on what was just typed, not on
  // the prompt as of the last render.
  await tab.send("Input.insertText", { text: "./egg" });
  await tab.key("Enter");
  await sleep(1500); // the egg mounts at once; the rest is slack for a loaded machine
  check("the egg starts", await tab.evaluate(`!!${T_POT}`));
});
await run(
  "phone terminal egg keeps the keyboard away (390×844, touch)",
  { ...PHONE, mobile: true },
  async (tab) => {
    await openTerm(tab);
    // The prompt has focus from the start (the terminal autofocuses it); put it away, then tap
    // the `ls -la` button, whose long listing nothing before it printed.
    await tab.evaluate(`document.activeElement.blur()`);
    await tab.tap(
      `[...document.querySelectorAll('${TERM} button[aria-pressed]')].find((b) => /ls -la/.test(b.textContent))`,
    );
    await sleep(250); // still typing itself out
    let st = await tab.evaluate(TERM_STATE);
    check("a command row button doesn't focus the prompt (no keyboard)", st.active !== "INPUT", st);
    await sleep(1800);
    const out = await tab.evaluate(TERM_TEXT);
    check("but it still types and runs the command", /184k/.test(out), { tail: out.slice(-120) });
    // Something tapped in the output runs without the prompt too; empty output focuses it.
    await tab.tap(
      `[...document.querySelectorAll('${TERM} [role="log"] button')].findLast((b) => /projects\\//.test(b.textContent))`,
    );
    await sleep(300);
    st = await tab.evaluate(TERM_STATE);
    check(
      "a folder tapped in the output opens without focusing the prompt",
      /cd ~\/projects && ls/.test(await tab.evaluate(TERM_TEXT)) && st.active !== "INPUT",
      st,
    );
    await tab.tap(
      `[...document.querySelectorAll('${TERM} [role="log"] > div')].findLast((d) => /cd ~/.test(d.textContent))`,
    );
    await sleep(200);
    st = await tab.evaluate(TERM_STATE);
    check("a tap on plain output focuses the prompt", st.active === "INPUT", st);
    await typeEgg(tab, true);
    st = await tab.evaluate(TERM_STATE);
    check("the egg is running", st.top !== null && st.pan !== null, st);
    check(
      "typing ./egg with the keyboard up puts it away (the prompt loses focus)",
      st.active !== "INPUT",
      st,
    );
  },
);
// The smallest phones: the pot's narrowest frame (288px) must fit between the terminal's side
// padding, so nothing runs off the side at 320px either.
await run(
  "phone terminal egg fits the width at 320px (320×900, touch)",
  { width: 320, height: 900, mobile: true },
  async (tab) => {
    await openTerm(tab);
    await typeEgg(tab);
    await sleep(1300);
    const st = await tab.evaluate(TERM_STATE);
    check("the egg is running", st.top !== null, st);
    check("nothing runs off the side of the screen", st.over <= 0, st);
  },
);
// An iPad with a hardware keyboard counts as touch but has no on-screen keyboard (no `data-kb`):
// the prompt keeps its focus, so Enter and ctrl-c still work.
await run(
  "phone terminal egg keeps the prompt without an on-screen keyboard (390×844, touch)",
  { ...PHONE, mobile: true },
  async (tab) => {
    await openTerm(tab);
    await typeEgg(tab);
    const st = await tab.evaluate(TERM_STATE);
    check("the egg is running", st.top !== null, st);
    check("the prompt keeps focus", st.active === "INPUT", st);
  },
);
// The alignment is a phone thing: on a desktop terminal shorter than the egg (a short window,
// browser zoom) the output stays pinned to the bottom, where the key hints are.
await run(
  "terminal egg stays pinned to the bottom on a short desktop window (1291×400)",
  { width: 1291, height: 400 },
  async (tab) => {
    await openTerm(tab);
    await typeEgg(tab);
    await sleep(1600); // past the settle timers
    const gap = await tab.evaluate(atBottom(TERM));
    check("the output is at its bottom", gap <= 2, { gap });
    check(
      "and the hints are in view",
      await tab.evaluate(
        `(() => { const b = ${shellBox(TERM)}; return /click the pot to start/.test(b.innerText) && b.scrollHeight - b.scrollTop - b.clientHeight <= 2; })()`,
      ),
    );
  },
);
for (const size of [
  { width: 390, height: 844 },
  { width: 375, height: 667 },
]) {
  await run(
    `phone terminal egg fills the output area (${size.width}×${size.height}, touch)`,
    { ...size, mobile: true },
    async (tab) => {
      await openTerm(tab);
      await typeEgg(tab);
      await sleep(1300);
      let st = await tab.evaluate(TERM_STATE);
      check("the block fills the output area, top edge to its bottom padding", aligned(st), st);
      check("nothing runs off the side of the screen", st.over <= 0, st);
      // A keyboard coming up and going away in steps, as iOS does (--vv-h/data-kb are the
      // visible area the viewport hook sets; a headless browser has no keyboard).
      const frame = (js) =>
        tab.evaluate(`(() => { const t = document.querySelector('${TERM} > div'); ${js} })()`);
      await frame(`t.style.setProperty("--vv-h", "${size.height - 336}px"); t.dataset.kb = "";`);
      await sleep(500);
      await frame(`t.style.setProperty("--vv-h", "${size.height - 140}px");`);
      await sleep(200);
      await frame(`t.style.removeProperty("--vv-h"); delete t.dataset.kb;`);
      await sleep(1600);
      st = await tab.evaluate(TERM_STATE);
      check("after the keyboard goes away it is aligned again", aligned(st), st);
    },
  );
}
await run(
  "phone terminal egg is played with buttons and held (390×844, touch)",
  { ...PHONE, mobile: true },
  async (tab) => {
    await openTerm(tab);
    await typeEgg(tab);
    await sleep(800);
    // A finger near the pot's top left, clear of the buttons.
    const tapPot = async () => {
      const p = await tab.evaluate(
        `(() => { const r = ${T_POT}.getBoundingClientRect(); return { x: Math.round(r.x + 20), y: Math.round(r.y + 20) }; })()`,
      );
      await tab.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [p] });
      await tab.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await sleep(300);
    };
    let st = await tab.evaluate(TERM_STATE);
    check("an untouched pot isn't held", st.top !== null && !st.held && st.pan === "pan-y", st);
    await tapPot();
    st = await tab.evaluate(TERM_STATE);
    check("a tap on the pot holds it", st.held && st.pan === "pinch-zoom", st);
    check("and doesn't open the keyboard", st.active !== "INPUT", st);
    check("or start the round", /soft-boiled/.test(await tab.evaluate(TERM_TEXT)), {
      tail: st.tail,
    });
    // A tap outside the block (the terminal's header text) lets go.
    await tab.tap(`document.querySelector('${TERM} > div').firstElementChild.firstElementChild`);
    await sleep(300);
    st = await tab.evaluate(TERM_STATE);
    check("a tap outside the block lets go", !st.held && st.pan === "pan-y", st);
    const logHas = (re, ms) =>
      tab.evaluate(
        `(async () => { for (let t = 0; t < ${ms}; t += 300) { if (${re}.test(${TERM_TEXT})) return true; await new Promise((r) => setTimeout(r, 300)); } return false; })()`,
      );
    check(
      "the start button starts the round",
      (await tab.tap(T_BTN("start"))) && (await logHas("/waiting for a rolling boil/", 3000)),
    );
    check("the round reaches the pull button", await logHas("/pull it at/", 12000));
    await tab.tap(T_BTN("pull them out"));
    check("the pull button pulls the eggs", await logHas("/into the ice bath/", 4000));
    check("and the round gets to the result", await logHas("/cooked on this device/", 20000));
    st = await tab.evaluate(TERM_STATE);
    check("the result's status fits the width", st.over <= 0, st);
    await tab.tap(T_BTN("quit"));
    await sleep(500);
    check(
      "quit brings the prompt back",
      await tab.evaluate(
        `getComputedStyle(document.querySelector('${TERM} input').parentElement).height !== "0px"`,
      ),
    );
    // The quit press was a tap inside the block, which held it: running ./egg again must not
    // start already held (the outline and touch-action on an untouched pot).
    await typeEgg(tab);
    st = await tab.evaluate(TERM_STATE);
    check("a new ./egg starts untouched", st.top !== null && !st.held && st.pan === "pan-y", st);
  },
);

// Terminal mode on a phone fills the screen: the header at the very top, the command row at
// the very bottom, nothing scrolling. (The on-screen keyboard, which a headless browser
// can't open, is covered by useVisualViewportFrame and the real-phone check.)
await run("phone terminal mode (390×844, touch)", { ...PHONE, mobile: true }, async (tab) => {
  await openTerm(tab);
  const r = await tab.evaluate(`(() => {
    const term = document.querySelector('[data-mode="term"] > div');
    const head = term?.firstElementChild?.getBoundingClientRect();
    const bar = term?.lastElementChild?.getBoundingClientRect();
    return {
      mode: document.querySelector("[data-mode]")?.dataset.mode,
      headTop: head && Math.round(head.top),
      barBottom: bar && Math.round(bar.bottom),
      h: innerHeight,
      scroll: scrollY,
      overflow: document.documentElement.scrollHeight - innerHeight,
    };
  })()`);
  check("terminal mode is on", r.mode === "term", r);
  check("the header is at the top of the screen", r.headTop === 0, r);
  check("the command row is at the bottom of the screen", r.barBottom === r.h, r);
  check("the page doesn't scroll", r.scroll === 0 && r.overflow <= 0, r);
  const TERM = '[data-mode="term"]';
  for (let i = 0; i < 3; i++) {
    await tab.send("Input.insertText", { text: "help" });
    await tab.key("Enter");
  }
  await sleep(300);
  await tab.evaluate(`${shellBox(TERM)}.scrollTop = 0`);
  await sleep(200);
  const tAway = await tab.evaluate(atBottom(TERM));
  check("terminal mode has output to scroll", tAway > 100, { tAway });
  await tab.evaluate(`document.querySelector('${TERM} input').focus()`);
  await tab.send("Input.insertText", { text: "l" });
  await sleep(300);
  const tBack = await tab.evaluate(atBottom(TERM));
  check("typing brings terminal mode back to its prompt", tBack <= 2, { tBack });
  // Focusing the prompt with no keyboard (a headless browser has none) isn't a keyboard: the
  // frame follows the visible area and the command row stays.
  await tab.evaluate(`document.querySelector('[data-mode="term"] input').focus()`);
  await sleep(300);
  const focus = await tab.evaluate(`(() => {
    const term = document.querySelector('[data-mode="term"] > div');
    return {
      kb: term.dataset.kb !== undefined,
      vvH: term.style.getPropertyValue("--vv-h"),
      h: innerHeight,
      bar: getComputedStyle(term.lastElementChild).display,
    };
  })()`);
  check(
    "focusing the prompt without a keyboard keeps the bar",
    !focus.kb && focus.vvH === focus.h + "px" && focus.bar !== "none",
    focus,
  );
  const sizes = await tab.evaluate(`(() => {
    const px = (e) => parseFloat(getComputedStyle(e).fontSize);
    const t = document.querySelector('[data-mode="term"]');
    const input = t.querySelector("input");
    return {
      log: px(t.querySelector('[role="log"]')),
      input: px(input) * new DOMMatrix(getComputedStyle(input).transform).a,
      real: px(input),
    };
  })()`);
  check(
    "terminal mode's output is 14px, its prompt looks the same and is 16px for iOS",
    sizes.log === 14 && Math.abs(sizes.input - sizes.log) < 0.1 && sizes.real >= 16,
    sizes,
  );
  const termRow = await tab.evaluate(`(() => {
    const t = document.querySelector('[data-mode="term"]');
    return { input: t.querySelector("input").offsetHeight, line: parseFloat(getComputedStyle(t.querySelector('[role="log"]')).lineHeight) };
  })()`);
  check(
    "terminal mode's prompt is as tall as a printed line",
    Math.abs(termRow.input - termRow.line) < 0.5,
    termRow,
  );
  const bars = await tab.evaluate(`(() => {
    const term = document.querySelector('[data-mode="term"] > div');
    const head = term.firstElementChild, row = term.lastElementChild;
    const cs = (e) => getComputedStyle(e);
    return {
      head: Math.round(head.getBoundingClientRect().height),
      row: Math.round(row.getBoundingClientRect().height),
      headPad: cs(head).paddingLeft,
      locked: document.documentElement.classList.contains("locked"),
      body: cs(document.body).position,
      rowPan: cs(row).touchAction,
      headPan: cs(head).touchAction,
      spark: [...row.querySelectorAll("span")].some((s) => /git log/.test(s.textContent) && s.getClientRects().length > 0),
    };
  })()`);
  check("the header and the command row are the same height", bars.head === bars.row, bars);
  check("the sparkline is left out on a phone", !bars.spark, bars);
  check("the page is locked, so nothing drags", bars.locked && bars.body === "fixed", bars);
  check("the bars take no vertical drag", bars.rowPan === "pan-x" && bars.headPan === "none", bars);
  // A keyboard up, simulated with the variables useVisualViewportFrame sets: the frame is the
  // 500px above it (shifted down 40px, as if iOS had panned), the prompt stays inside, and the
  // command row is gone (it comes back with the keyboard closed).
  await tab.evaluate(`(() => {
    const term = document.querySelector('[data-mode="term"] > div');
    term.style.setProperty("--vv-top", "40px");
    term.style.setProperty("--vv-h", "500px");
    term.dataset.kb = "";
  })()`);
  await sleep(300); // the output re-pins to the prompt when its pane resizes
  const k = await tab.evaluate(`(() => {
    const term = document.querySelector('[data-mode="term"] > div');
    const rect = (e) => e.getBoundingClientRect();
    const input = term.querySelector("input");
    return {
      headTop: Math.round(rect(term.firstElementChild).top),
      bar: getComputedStyle(term.lastElementChild).display,
      inputBottom: Math.round(rect(input).bottom),
    };
  })()`);
  check("with a keyboard the header stays at the top of the visible area", k.headTop === 40, k);
  check("the command row is out of the way", k.bar === "none", k);
  check("the prompt stays above the keyboard", k.inputBottom <= 540, k);
});

// The gui's bars stay put on a phone: the nav at the very top and the bottom bar at the very
// bottom of the screen at every scroll position, and again after the window's height changes
// (Safari's toolbar collapsing and coming back changes innerHeight like this).
await run(
  "phone bars stay put while scrolling (390×844, touch)",
  { ...PHONE, mobile: true },
  async (tab) => {
    await tab.go("#home");
    const edges = () =>
      tab.evaluate(`(() => ({
      navTop: Math.round(document.querySelector("nav").getBoundingClientRect().top),
      barBottom: Math.round(document.querySelector("footer").getBoundingClientRect().bottom),
      h: innerHeight,
      y: Math.round(scrollY),
    }))()`);
    const holds = async (label) => {
      for (const y of [0, 700, 1800, 1e6]) {
        await tab.evaluate(`scrollTo(0, ${y})`);
        await sleep(250);
        const e = await edges();
        check(
          `${label}: the nav is at the top and the bar at the bottom (scrolled to ${e.y})`,
          e.navTop === 0 && Math.abs(e.barBottom - e.h) <= 1, // at the page's end a fractional height can leave <1px
          e,
        );
      }
    };
    // iOS's rubber-band bounce moved the whole page, the nav and bar included (phone telemetry:
    // the nav reached top +157 at the top, the bar went past the screen's bottom at the end).
    const bounce = await tab.evaluate(
      `getComputedStyle(document.documentElement).overscrollBehaviorY`,
    );
    check("the page doesn't rubber-band on touch", bounce === "none", { bounce });
    await holds("at 844px");
    for (const height of [760, 844, 700]) {
      await tab.send("Emulation.setDeviceMetricsOverride", {
        width: 390,
        height,
        deviceScaleFactor: 1,
        mobile: true,
      });
      await sleep(400);
      await holds("after the window became " + height + "px tall");
    }
  },
);

// The embedded shell on a phone with a keyboard up (set by hand: a headless browser has no
// keyboard, the real one is covered by the phone check): the panel is the visible area above
// the keyboard, inset 8px, wherever iOS has panned the page to.
await run(
  "phone embedded shell with a keyboard (390×844, touch)",
  { ...PHONE, mobile: true },
  async (tab) => {
    await tab.go("#home");
    await tab.tap(navButton("menu"));
    await sleep(300);
    await tab.tap(menuRow("terminal"));
    await sleep(700);
    const shell = `document.querySelector('[aria-label="embedded shell"]')`;
    // Typing returns the output to the prompt, even after scrolling up to read.
    await focusEmbed(tab);
    for (let i = 0; i < 3; i++) {
      await tab.send("Input.insertText", { text: "help" });
      await tab.key("Enter");
    }
    await sleep(300);
    await tab.evaluate(`${shellBox(EMBED)}.scrollTop = 0`);
    await sleep(200);
    const away = await tab.evaluate(atBottom(EMBED));
    check("the embedded shell has output to scroll", away > 100, { away });
    await tab.evaluate(`document.querySelector('${EMBED} input').focus()`);
    await tab.send("Input.insertText", { text: "l" });
    await sleep(300);
    const back = await tab.evaluate(atBottom(EMBED));
    check("typing brings the embedded shell back to its prompt", back <= 2, { back });
    const rest = await tab.evaluate(`(() => {
    const r = ${shell}.getBoundingClientRect();
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), h: innerHeight };
  })()`);
    check(
      "without a keyboard the panel sits between the bars",
      rest.top > 40 && rest.bottom < rest.h - 40,
      rest,
    );
    await tab.evaluate(`(() => {
    const el = ${shell};
    el.style.setProperty("--vv-top", "40px");
    el.style.setProperty("--vv-h", "400px");
    el.dataset.kb = "";
  })()`);
    await sleep(300);
    const kb = await tab.evaluate(`(() => {
    const r = ${shell}.getBoundingClientRect();
    return { top: Math.round(r.top), bottom: Math.round(r.bottom) };
  })()`);
    check(
      "with a keyboard the panel fills the visible area, inset 8px",
      kb.top === 48 && kb.bottom === 432,
      kb,
    );
  },
);

// The command rows. On a phone the embedded shell works by tapping alone: it opens without
// focusing the prompt (a focused prompt is what raises the keyboard), a button types its command
// out and runs it, and `cd ..` leads the row inside a folder.
const ROW = (root) => `document.querySelector('${root} [data-command-row]')`;
const ROW_BTN = (root, label) =>
  `[...${ROW(root)}.querySelectorAll("button")].find((b) => b.textContent.endsWith(${JSON.stringify(label)}))`;
const ROW_STATE = (root) => `(() => {
  const row = ${ROW(root)}, input = document.querySelector('${root} input');
  return {
    labels: row && [...row.querySelectorAll("button")].map((b) => b.textContent),
    left: row && Math.round(row.scrollLeft),
    height: row && Math.round(row.getBoundingClientRect().height),
    shown: !!row && getComputedStyle(row).display !== "none",
    prompt: input?.value,
    typing: document.activeElement === input,
    text: document.querySelector('${root} [role="log"]')?.innerText,
  };
})()`;
await run(
  "embedded command row works without the keyboard (390×844, touch)",
  { ...PHONE, mobile: true },
  async (tab) => {
    const state = () => tab.evaluate(ROW_STATE(EMBED));
    await tab.go("#home");
    await tab.tap(navButton("menu"));
    await sleep(300);
    await tab.tap(menuRow("terminal"));
    await sleep(700);
    let s = await state();
    check(
      "it lists its seven commands in a 44px row",
      s.labels?.join("|") === "ls|cd projects|cd experience|cd skills|whoami|cat resume.md|help" &&
        s.shown &&
        s.height === 44,
      s,
    );
    check("opening the shell doesn't focus the prompt", !s.typing, s);
    check(
      "focus is on the shell itself",
      await tab.evaluate(`document.activeElement === document.querySelector('${EMBED}')`),
    );
    // Start from a scrolled row, so its going back to the start shows.
    await tab.evaluate(`${ROW(EMBED)}.scrollLeft = 60`);
    await sleep(100);
    s = await state();
    check("the row scrolls sideways", s.left === 60, s);
    await tab.tap(ROW_BTN(EMBED, "cd projects"));
    await sleep(400);
    s = await state();
    check(
      "the command types itself into the prompt",
      s.prompt.length > 0 && "cd ~/projects && ls".startsWith(s.prompt),
      s,
    );
    await sleep(1800);
    s = await state();
    check("then it runs and lists the folder", /hackathon\//.test(s.text), s);
    check("cd .. now leads the row, scrolled to its start", s.labels[0] === "cd .." && !s.left, s);
    check("and the prompt still isn't focused", !s.typing, s);
    // An output item runs without the keyboard too.
    await tab.tap(
      `[...document.querySelectorAll('${EMBED} [role="log"] button')].find((b) => b.textContent === "hackathon/")`,
    );
    await sleep(400);
    s = await state();
    check(
      "a folder tapped in the output opens, with no focus on the prompt",
      /cd ~\/projects\/hackathon/.test(s.text) && !s.typing,
      s,
    );
    // Past the row's right edge now that cd .. leads it: scrolled to first, as a visitor would.
    await tab.evaluate(`${ROW(EMBED)}.scrollLeft = 1e4`);
    await sleep(100);
    await tab.tap(ROW_BTN(EMBED, "cd skills"));
    await sleep(2000);
    s = await state();
    check(
      "a cd works from inside another folder",
      /cd ~\/skills/.test(s.text) && !/no such file/.test(s.text),
      s,
    );
    await tab.tap(ROW_BTN(EMBED, "cd .."));
    await sleep(1500);
    s = await state();
    check("cd .. goes home and leaves the row", s.labels[0] === "ls", s);
    // Closing mid-command cancels it: nothing is left in the prompt or run later.
    const before = s.text;
    await tab.tap(ROW_BTN(EMBED, "cd projects"));
    await sleep(300);
    s = await state();
    check("a command is mid-way", s.prompt.length > 0, s);
    await tab.key("Escape");
    await sleep(1500);
    check("esc closes the shell", !(await tab.evaluate(`!!document.querySelector('${EMBED}')`)));
    await tab.key("`");
    await sleep(600);
    s = await state();
    check("the cancelled command never ran", s.prompt === "" && s.text === before, s);
    // Tapping the prompt still focuses it; with a keyboard up the row goes.
    await tab.tap(`document.querySelector('${EMBED} input')`);
    await sleep(200);
    check("a tap on the prompt focuses it", (await state()).typing);
    await tab.evaluate(`document.querySelector('${EMBED}').dataset.kb = ""`);
    check("with a keyboard up the row is hidden", !(await state()).shown);
    // Swiped sideways, then a folder typed while the keyboard hides it: back at its start.
    await tab.evaluate(`delete document.querySelector('${EMBED}').dataset.kb`);
    await tab.evaluate(`${ROW(EMBED)}.scrollLeft = 60`);
    await sleep(100);
    check("the row is scrolled", (await state()).left === 60);
    await tab.evaluate(`document.querySelector('${EMBED}').dataset.kb = ""`);
    await focusEmbed(tab);
    await tab.send("Input.insertText", { text: "cd projects" });
    await tab.key("Enter");
    await sleep(300);
    await tab.evaluate(`delete document.querySelector('${EMBED}').dataset.kb`);
    await sleep(300);
    s = await state();
    check("the row comes back at its start", s.labels[0] === "cd .." && s.left === 0, s);
    // Something else tapped while a command types itself out: only that runs.
    await tab.tap(ROW_BTN(EMBED, "cd projects"));
    await sleep(300);
    check("cd projects is typing", (await state()).prompt.length > 0);
    await tab.evaluate(
      `[...document.querySelectorAll('${EMBED} [role="log"] button')].findLast((b) => b.textContent === "hackathon/").click()`,
    );
    await sleep(2000);
    s = await state();
    check(
      "tapping output cancels the command typing itself out",
      s.prompt === "" && /hackathon && ls\n[^%]*$/.test(s.text),
      s,
    );
  },
);
// How far the last echoed command sits below the pane's top edge, and the prompt below its bottom.
const READING = (root) => `(() => {
  const log = document.querySelector('${root} [role="log"]');
  const pane = ${shellBox(root)}.getBoundingClientRect();
  const cmd = [...log.querySelectorAll("[data-line]")].findLast((l) => l.children.length === 2);
  const input = document.querySelector('${root} input').getBoundingClientRect();
  return {
    cmd: cmd?.lastElementChild.textContent,
    cmdAt: Math.round(cmd?.getBoundingClientRect().top - pane.top),
    promptAt: Math.round(input.bottom - pane.bottom),
    focused: document.activeElement.tagName === "INPUT",
  };
})()`;
const FROM_THE_TOP = (s) =>
  s.cmd?.endsWith("resume.md") && Math.abs(s.cmdAt) <= 1 && s.promptAt > 200;
const RESUME_TEXT = (root) =>
  `[...document.querySelectorAll('${root} [role="log"] > div')].findLast((l) => /^\\s*education\\s*$/.test(l.innerText))`;
// The resume as text: its button in each shell prints it, ending on the way to the PDF.
const RESUME_SHOWN = (root) => `(() => {
  const log = document.querySelector('${root} [role="log"]');
  const hint = [...log.querySelectorAll("button")].find((b) => b.textContent === "try: xdg-open resume.pdf");
  return {
    said: /technical skills[^]*City of Waterloo[^]*puppetmaster/.test(log.innerText),
    hint: !!hint,
    link: !!log.querySelector('a[href="https://github.com/Danh295"]'),
    over: log.scrollWidth - log.clientWidth,
    y: Math.round(scrollY),
    ...(${READING(root)}),
  };
})()`;
await run(
  "cat resume.md from the embedded row (390×844, touch)",
  { ...PHONE, mobile: true },
  async (tab) => {
    await tab.go("#skills"); // scrolled, so a jump to the top would show
    await tab.tap(navButton("menu"));
    await sleep(300);
    await tab.tap(menuRow("terminal"));
    await sleep(700);
    const y = await tab.evaluate("Math.round(scrollY)");
    check("premise: the page is scrolled", y > 500, { y });
    await tab.evaluate(`${ROW(EMBED)}.scrollLeft = 1e4`);
    await sleep(100);
    await tab.tap(ROW_BTN(EMBED, "cat resume.md"));
    await sleep(1800);
    const s = await tab.evaluate(RESUME_SHOWN(EMBED));
    check("it prints the resume with its links and the pdf hint", s.said && s.hint && s.link, s);
    check("nothing runs off the side", s.over <= 0, s);
    check("the page behind stays where it was", s.y === y, { ...s, was: y });
    check("it is shown from its first line", FROM_THE_TOP(s), s);
    await tab.tap(RESUME_TEXT(EMBED));
    await sleep(400);
    const tapped = await tab.evaluate(READING(EMBED));
    check(
      "tapping its text keeps the place and the keyboard away",
      FROM_THE_TOP(tapped) && !tapped.focused,
      tapped,
    );
    await tab.evaluate(`${ROW(EMBED)}.scrollLeft = 0`);
    await sleep(100);
    await tab.tap(ROW_BTN(EMBED, "ls"));
    await sleep(1500);
    const next = await tab.evaluate(READING(EMBED));
    check(
      "the next command goes back to the prompt",
      next.cmd === "ls" && next.promptAt <= 0,
      next,
    );
  },
);
await run("cat resume.md is terminal mode's 7 (1291×808)", DESKTOP, async (tab) => {
  await openTerm(tab);
  await tab.evaluate(`document.querySelector('${TERM} input').focus()`);
  await tab.key("7");
  await sleep(1800);
  const s = await tab.evaluate(RESUME_SHOWN(TERM));
  check("it prints the resume with its links and the pdf hint", s.said && s.hint && s.link, s);
  check("it is shown from its first line", FROM_THE_TOP(s), s);
  await tab.click(RESUME_TEXT(TERM));
  await sleep(300);
  const clicked = await tab.evaluate(READING(TERM));
  check(
    "clicking its text focuses the prompt and keeps the place",
    FROM_THE_TOP(clicked) && clicked.focused,
    clicked,
  );
  // Pressed only: the release would open GitHub. A press focuses a link in Chrome.
  const at = await tab.evaluate(`(() => {
    const r = document.querySelector('${TERM} [role="log"] a[href="https://github.com/Danh295"]').getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  const mouse = (type, p) =>
    tab.send("Input.dispatchMouseEvent", { type, ...p, button: "left", clickCount: 1 });
  await mouse("mousePressed", at);
  await sleep(300);
  const pressed = await tab.evaluate(
    `({ ...(${READING(TERM)}), link: document.activeElement.tagName === "A" })`,
  );
  await mouse("mouseReleased", { x: at.x, y: at.y + 200 });
  check("premise: the press focused the link", pressed.link, pressed);
  check("pressing a link doesn't move it away", FROM_THE_TOP(pressed), pressed);
  await tab.evaluate(`document.querySelector('${TERM} input').focus()`);
  await tab.key("ArrowUp");
  await sleep(300);
  const recalled = await tab.evaluate(READING(TERM));
  check("a recalled command shows the prompt", recalled.promptAt <= 0, recalled);
  await tab.key("Enter");
  await sleep(300);
  const rerun = await tab.evaluate(READING(TERM));
  check("run again, it is back at its first line", FROM_THE_TOP(rerun), rerun);
  await tab.key("h");
  await sleep(300);
  const typed = await tab.evaluate(READING(TERM));
  check("typing goes back to the prompt", typed.promptAt <= 0, typed);
});

await run(
  "cat resume.md still shows its start when the shell reopens (1291×808)",
  DESKTOP,
  async (tab) => {
    await tab.go("#home");
    await tab.key("`");
    await sleep(700);
    await tab.send("Input.insertText", { text: "cat resume.md" });
    await tab.key("Enter");
    await sleep(400);
    const first = await tab.evaluate(READING(EMBED));
    check("premise: it is shown from its first line", FROM_THE_TOP(first), first);
    await tab.key("Escape");
    await sleep(500);
    check("premise: the shell closed", await tab.evaluate(`!document.querySelector('${EMBED}')`));
    await tab.key("`");
    await sleep(700);
    const again = await tab.evaluate(READING(EMBED));
    check(
      "reopened, it is at its start with the prompt focused",
      FROM_THE_TOP(again) && again.focused,
      again,
    );
    await tab.send("Input.insertText", { text: "who" });
    await sleep(300);
    await tab.key("Escape");
    await sleep(500);
    await tab.key("`");
    await sleep(700);
    const half = await tab.evaluate(
      `({ ...(${READING(EMBED)}), typed: document.querySelector('${EMBED} input').value })`,
    );
    check(
      "reopened on a half-typed command, it shows it",
      half.typed === "who" && half.promptAt <= 0,
      half,
    );
  },
);

// A touch screen keeps :hover on the last thing tapped: a tapped button must not stay filled.
await run(
  "a tapped button doesn't stay filled (390×844, touch)",
  { ...PHONE, mobile: true },
  async (tab) => {
    const look = (el) =>
      tab.evaluate(`(() => {
      const el = ${el};
      return { hovered: el.matches(":hover"), bg: getComputedStyle(el).backgroundColor };
    })()`);
    const clear = "rgba(0, 0, 0, 0)";
    await tab.go("#home");
    await tab.tap(navButton("menu"));
    await sleep(300);
    await tab.tap(menuRow("terminal"));
    await sleep(700);
    const ls = ROW_BTN(EMBED, "ls");
    await tab.tap(ls);
    await sleep(1500);
    let l = await look(ls);
    check("the browser still counts ls as hovered", l.hovered, l);
    check("ls is back to plain", l.bg === clear, l);
    const folder = `[...document.querySelectorAll('${EMBED} [role="log"] button')].find((b) => b.textContent === "projects/")`;
    await tab.tap(folder);
    await sleep(1000);
    l = await look(folder);
    check("so is a folder tapped in the output", l.hovered && l.bg === clear, l);
  },
);
await run("no command row in the embedded shell on desktop (1291×808)", DESKTOP, async (tab) => {
  await tab.go("#home");
  await tab.key("`");
  await sleep(600);
  const s = await tab.evaluate(ROW_STATE(EMBED));
  check("no row, and the prompt has focus", s.labels === null && s.typing, s);
});
await run("terminal command row inside a folder (1291×808)", DESKTOP, async (tab) => {
  await openTerm(tab);
  await tab.evaluate(`document.querySelector('${TERM} input').focus()`);
  await tab.send("Input.insertText", { text: "cd projects" });
  await tab.key("Enter");
  await sleep(300);
  let s = await tab.evaluate(ROW_STATE(TERM));
  check("cd .. leads the row", s.labels[0] === "cd .." && s.labels.length === 11, s);
  // 3 is still `tree projects`, and it works from in here.
  await tab.key("3");
  await sleep(1500);
  s = await tab.evaluate(ROW_STATE(TERM));
  check(
    "3 still runs tree projects",
    /tree ~\/projects/.test(s.text) && /directories/.test(s.text) && !/error opening/.test(s.text),
    { tail: s.text.slice(-200) },
  );
  await tab.evaluate(`${ROW_BTN(TERM, "cd ..")}.click()`);
  await sleep(1200);
  s = await tab.evaluate(ROW_STATE(TERM));
  check("cd .. goes home and leaves the row", s.labels.length === 10, s);
  // The digit's command is stopped before it runs.
  await tab.key("3");
  await sleep(250);
  await tab.evaluate(
    `document.querySelector('${TERM} input').dispatchEvent(new KeyboardEvent("keydown", { key: "c", ctrlKey: true, bubbles: true }))`,
  );
  await sleep(1200);
  const after = await tab.evaluate(ROW_STATE(TERM));
  check(
    "ctrl-c cancels a command typing itself out",
    after.prompt === "" &&
      /\^C/.test(after.text) &&
      after.text.split("directories").length === s.text.split("directories").length,
    { tail: after.text.slice(-120) },
  );
});

// While a shell has the keyboard up (html.locked), nothing may drag the page: telemetry from an
// iPhone showed the page panning 216px under the pinned nav and bar, which teleported. The
// gui's bars are hidden while it's locked, the page takes only pinch zoom, and a shell's
// output scrolls without handing the drag on to the page.
await run(
  "a locked page can't be dragged (390×844, touch)",
  { ...PHONE, mobile: true },
  async (tab) => {
    await tab.go("#home");
    await tab.tap(navButton("menu"));
    await sleep(300);
    await tab.tap(menuRow("terminal"));
    await sleep(700);
    await tab.evaluate(`document.documentElement.classList.add("locked")`);
    const s = await tab.evaluate(`(() => {
    const cs = (e) => getComputedStyle(e);
    let box = document.querySelector('[aria-label="embedded shell"] [role="log"]');
    while (box && cs(box).overflowY !== "auto") box = box.parentElement;
    return {
      html: cs(document.documentElement).touchAction,
      nav: cs(document.querySelector("nav")).visibility,
      bar: cs(document.querySelector("footer")).visibility,
      boxPan: cs(box).touchAction,
      boxChain: cs(box).overscrollBehaviorY,
    };
  })()`);
    check("the page takes only pinch zoom", s.html === "pinch-zoom", s);
    check("the gui's bars are hidden", s.nav === "hidden" && s.bar === "hidden", s);
    check("the shell's output scrolls up and down", s.boxPan === "pan-y", s);
    check("and doesn't hand the drag on to the page", s.boxChain === "contain", s);
  },
);

// A heading's box must contain its typing cursor's ink. The "type" effect draws a full-block
// cursor that sticks out below (and above) the heading's line box; Safari repaints only the
// box, so on a phone a strip of the block was left under the first letter ("hey, i'm_danny")
// until the page was scrolled. The check measures the glyph with the heading's own font.
const INK_OVERFLOW = (sel) => `(async () => {
  await document.fonts.ready;
  const h = document.querySelector(${JSON.stringify(sel)});
  const cs = getComputedStyle(h);
  const c = document.createElement("canvas").getContext("2d");
  c.font = cs.fontWeight + " " + cs.fontSize + " " + cs.fontFamily;
  const m = c.measureText("█");
  const fs = parseFloat(cs.fontSize);
  const lh = cs.lineHeight === "normal" ? fs * 1.2 : parseFloat(cs.lineHeight);
  const half = (lh - (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent)) / 2;
  return {
    above: Math.max(0, m.actualBoundingBoxAscent - (m.fontBoundingBoxAscent + half)),
    below: Math.max(0, m.actualBoundingBoxDescent - (m.fontBoundingBoxDescent + half)),
    padTop: parseFloat(cs.paddingTop),
    padBottom: parseFloat(cs.paddingBottom),
    marginTop: parseFloat(cs.marginTop),
    marginBottom: parseFloat(cs.marginBottom),
  };
})()`;
await run(
  "headings contain their cursor's ink (390×844, touch)",
  { ...PHONE, mobile: true },
  async (tab) => {
    await tab.go("#home");
    for (const [label, path, sel] of [
      ["the hero heading", "#home", "h1"],
      ["a project's heading", "projects/ai-room-editor/", "[data-detail-title]"],
    ]) {
      await tab.go(path);
      const k = await tab.evaluate(INK_OVERFLOW(sel));
      check(
        label + "'s box covers the cursor's ink above and below",
        k.padTop >= k.above && k.padBottom >= k.below,
        k,
      );
      check(
        label + " keeps its layout (the padding is cancelled by an equal negative margin)",
        k.marginTop === -k.padTop && k.marginBottom === -k.padBottom,
        k,
      );
    }
  },
);

await run(
  "the menu closes when the window grows past 600px",
  { ...PHONE, mobile: true },
  async (tab) => {
    await tab.go("#home");
    await tab.tap(navButton("menu"));
    await sleep(300);
    const open = () => tab.evaluate(`document.querySelectorAll('[role="dialog"]').length`);
    check("the menu is open", (await open()) === 1);
    await tab.send("Emulation.setDeviceMetricsOverride", {
      width: 800,
      height: 844,
      deviceScaleFactor: 1,
      mobile: true,
    });
    await sleep(500);
    check("it closes at 800px wide", (await open()) === 0);
  },
);

// Key labels: [data-hint] (one-character keys) and [data-keyhint] (esc, enter, arrows) that
// are on screen, and the touch wording that stands in for them.
const LABELS_SHOWN = `[...document.querySelectorAll("[data-hint],[data-keyhint]")].filter((e) => e.getClientRects().length > 0).length`;
const START_TEXT = `document.querySelector("[data-egg]")?.innerText.trim()`;

// Desktop is unchanged by all of the above: a mouse never holds the egg, and the pot keeps its
// own touch-action and no outline.
await run("the egg frame is unchanged on a desktop (1291×808)", DESKTOP, async (tab) => {
  await tab.go("#home");
  await tab.evaluate(`${EGG_PANEL}.scrollIntoView({ block: "center" })`);
  await sleep(400);
  await tab.click(`document.querySelector("[data-egg]")`);
  await sleep(500);
  const s = await tab.evaluate(`(() => {
    const panel = ${EGG_PANEL};
    return {
      held: panel.hasAttribute("data-held"),
      pan: getComputedStyle(${EGG_POT}).touchAction,
      outline: getComputedStyle(panel).outlineStyle,
      h: Math.round(panel.getBoundingClientRect().height),
      vh: innerHeight,
    };
  })()`);
  check("a mouse press in the frame doesn't hold it", !s.held, s);
  check("the pot keeps pan-y", s.pan === "pan-y", s);
  check("and there is no outline", s.outline === "none", s);
  check("the panel isn't stretched to the viewport", s.h < s.vh - 100, s);
});

await run("touch screens show no key labels (390×844)", { ...PHONE, mobile: true }, async (tab) => {
  await tab.go("#home");
  check(
    "the emulation is a touch screen",
    await tab.evaluate(`matchMedia("(hover: none) and (pointer: coarse)").matches`),
  );
  check("no key label is on screen", (await tab.evaluate(LABELS_SHOWN)) === 0, {
    shown: await tab.evaluate(LABELS_SHOWN),
  });
  check("the egg's start box says tap", (await tab.evaluate(START_TEXT)) === "tap to start", {
    text: await tab.evaluate(START_TEXT),
  });
  await tab.evaluate(`document.querySelector("[data-egg]").scrollIntoView({ block: "center" })`);
  await sleep(400);
  await tab.tap(`document.querySelector("[data-egg]")`);
  await sleep(500);
  const rule = await tab.evaluate(
    `[...document.querySelectorAll('[role="dialog"][aria-label="how to play"] div')].map((d) => d.innerText).find((t) => t.includes("pull them out"))`,
  );
  check("the rules card says tap, with no key names", /exactly \d.*: tap$/.test(rule ?? ""), {
    rule,
  });
  await tab.tap(navButton("menu"));
  await sleep(300);
  await tab.tap(menuRow("terminal"));
  await sleep(600);
  const px = await tab.evaluate(
    `parseFloat(getComputedStyle(document.querySelector('[aria-label="embedded shell"] input')).fontSize)`,
  );
  check("the shell's prompt is 16px or more, so iOS doesn't zoom", px >= 16, { px });
  // The prompt stays 16px (smaller and iOS zooms the page when it takes focus) but is scaled
  // down, so it looks like the 14px output above it.
  const looks = await tab.evaluate(`(() => {
    const sh = document.querySelector('[aria-label="embedded shell"]');
    const input = sh.querySelector("input");
    const scale = new DOMMatrix(getComputedStyle(input).transform).a;
    return {
      log: parseFloat(getComputedStyle(sh.querySelector('[role="log"]')).fontSize),
      input: parseFloat(getComputedStyle(input).fontSize) * scale,
    };
  })()`);
  check(
    "the embedded shell's output is 14px and its prompt looks the same size",
    looks.log === 14 && Math.abs(looks.input - looks.log) < 0.1,
    looks,
  );
  // The prompt line and a printed line are the same height, or pressing Enter shifts the text
  // (a 16px prompt scaled to look 14px sat in a row ~3px taller than the 14px lines).
  const rowH = await tab.evaluate(`(() => {
    const sh = document.querySelector('[aria-label="embedded shell"]');
    const input = sh.querySelector("input");
    return { input: input.offsetHeight, line: parseFloat(getComputedStyle(sh.querySelector('[role="log"]')).lineHeight) };
  })()`);
  check(
    "the embedded shell's prompt is as tall as a printed line",
    Math.abs(rowH.input - rowH.line) < 0.5,
    rowH,
  );
  check(
    "the shell's close button has no [esc] label",
    !(
      await tab.evaluate(`document.querySelector('[aria-label="embedded shell"] button').innerText`)
    ).includes("[esc]"),
  );
});

// A touch tablet (wide enough for the frames' right-hand legends): the key legend goes,
// the skills legend (not a key label) stays.
await run(
  "touch tablet keeps the skills legend (820×1180)",
  { width: 820, height: 1180, mobile: true },
  async (tab) => {
    await tab.go("#skills");
    const legends = await tab.evaluate(
      `[...document.querySelectorAll("[data-sec] > span")].filter((e) => e.getClientRects().length > 0).map((e) => e.innerText.trim()).join("|")`,
    );
    check("the skills legend shows", legends.includes("share of"), { legends });
    check(
      "its hover wording is a key label, so touch drops it",
      !legends.includes("hover or tab"),
      {
        legends,
      },
    );
    check("no key legend shows", !legends.includes("[↲]") && !legends.includes("move"), {
      legends,
    });
  },
);

// A skill row is a name, a 16-cell bar and the project·job·course counts: all three must fit
// their columns (the longest name is "Hugging Face"), down to the smallest phones.
for (const size of [
  { width: 390, height: 844 },
  { width: 360, height: 740 },
  { width: 320, height: 640 },
]) {
  await run(
    `skills rows fit at ${size.width}px (${size.width}×${size.height}, touch)`,
    { ...size, mobile: true },
    async (tab) => {
      await tab.go("#skills");
      const st = await tab.evaluate(`(() => {
        const rows = [...document.querySelectorAll("#skills [data-skillrow]")];
        const over = (e) => e.scrollWidth - e.clientWidth;
        return {
          rows: rows.length,
          page: document.documentElement.scrollWidth - innerWidth,
          row: Math.max(...rows.map(over)),
          name: Math.max(...rows.map((r) => over(r.firstElementChild))),
        };
      })()`);
      // A phone has no hover, so each row prints what it was used in underneath (always shown:
      // nothing toggles, so no layout moves under a jump).
      const used = await tab.evaluate(`(() => {
        const lines = [...document.querySelectorAll("#skills [data-used]")];
        return {
          lines: lines.length,
          shown: lines.filter((l) => l.getClientRects().length > 0 && /^used in: ./.test(l.innerText)).length,
          hidden: lines.filter((l) => l.getAttribute("aria-hidden") !== "true").length,
        };
      })()`);
      check(
        "every row shows its used-in line, and screen readers don't hear it twice",
        used.lines > 20 && used.shown === used.lines && used.hidden === 0,
        used,
      );
      check("the skill rows are there", st.rows > 20, st);
      check("no row runs past its box, no name past its column", st.row <= 0 && st.name <= 0, st);
      check("the page doesn't scroll sideways", st.page <= 0, st);
    },
  );
}

// With a mouse the used-in line is the row's tooltip, not text on the page.
await run(
  "skills rows keep their used-in line off the page until hovered on desktop (1291×808)",
  DESKTOP,
  async (tab) => {
    await tab.go("#skills");
    const shown = await tab.evaluate(
      `[...document.querySelectorAll("#skills [data-used]")].filter((l) => l.getClientRects().length > 0).length`,
    );
    check("no used-in line takes space under a row", shown === 0, { shown });
    check(
      "no panel is rendered until a row is hovered or focused",
      (await tab.evaluate(`document.querySelectorAll("#skills [data-skill-panel]").length`)) === 0,
    );
  },
);

// A skill's "used in" panel: the projects it was used in as buttons (a job merged with its
// project among them), then the jobs and courses in one muted line. Clicking a project goes to
// its row in the list, selected but not opened, whatever folder filter was on.
const SKILL = (name) => `document.querySelector('#skills [data-skill="${name}"]')`;
const PANEL = `document.querySelector("#skills [data-skill-panel]")`;
// The panel's project buttons whose name isn't ppeo scan (the only professional-folder project).
const NOT_PPEO = `[...document.querySelectorAll("#skills [data-skill-panel] button")].filter((b) => !b.innerText.includes("ppeo scan"))`;
// A project button's name: without the tree prefix, the " at org" and the "(via …)".
const projName = `(b) => b.innerText.replace(/^.*█\\s*/, "").replace(/\\s+at\\s.*$/, "").replace(/\\s*\\(.*$/, "").trim()`;
// Where the page is after a jump to a project row: no project page, the row selected inside the
// band.
const LANDED = (title) => `(() => {
  const cs = getComputedStyle(document.documentElement),
    nav = parseFloat(cs.getPropertyValue("--nav-h")) || 56, bar = parseFloat(cs.getPropertyValue("--bar-h")) || 40,
    row = document.querySelector('[data-row][aria-current="true"]'), r = row && row.getBoundingClientRect();
  return { path: location.pathname, detail: !!document.querySelector("[data-detail-title]"),
    all: document.querySelector('[aria-label="project folders"] button[aria-pressed="true"]')?.innerText.includes("projects/"),
    row: row ? row.innerText : null, named: !!row && row.innerText.includes(${JSON.stringify(title)}),
    inBand: !!r && r.top >= nav - 1 && r.bottom <= innerHeight - bar + 1,
    focused: document.activeElement === row, panel: !!document.querySelector("#skills [data-skill-panel]") };
})()`;

await run("skills panel jumps to a project (1291×808)", DESKTOP, async (tab) => {
  await tab.go("#home");
  // Filter the list to the professional folder, so the project picked below is hidden by it.
  await tab.click(
    `[...document.querySelectorAll('[aria-label="project folders"] button')].find((b) => b.innerText.includes("professional"))`,
  );
  await sleep(300);
  await tab.evaluate(`document.getElementById("skills").scrollIntoView({ block: "center" })`);
  await sleep(500);
  const height = await tab.evaluate(`document.documentElement.scrollHeight`);
  const at = await tab.evaluate(
    `(() => { const r = ${SKILL("Python")}.getBoundingClientRect(); return { x: r.x + 30, y: r.y + r.height / 2 }; })()`,
  );
  await tab.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...at });
  await sleep(250);
  const panel = await tab.evaluate(`(() => {
    const p = ${PANEL}; if (!p) return null;
    const r = p.getBoundingClientRect(), last = p.lastElementChild;
    return { projects: p.querySelectorAll("button").length, first: p.children[0].tagName,
      mutedLast: last.tagName === "DIV", rest: last.innerText, bottom: Math.round(r.bottom), h: document.documentElement.scrollHeight,
      sr: document.querySelectorAll("#skills [data-skill-panel]").length };
  })()`);
  check("hovering a skill opens one panel", panel && panel.sr === 1, panel);
  check(
    "it lists projects as buttons, then a muted jobs and courses line",
    panel && panel.projects > 0 && panel.mutedLast && /[▓▒]/.test(panel.rest),
    panel,
  );
  check("opening it changes no height", panel && panel.h === height, { panel, height });
  const title = await tab.evaluate(`(${projName})(${NOT_PPEO}[0])`);
  await tab.click(`${NOT_PPEO}[0]`);
  await sleep(1500);
  const after = await tab.evaluate(LANDED(title));
  check("a project outside the filter is listed under its name", title.length > 0, { title });
  check(
    "the click opened no project page",
    !/\/projects\//.test(after.path) && !after.detail,
    after,
  );
  check("the folder filter went back to all", after.all === true, after);
  check("its row is the selected one", after.named, after);
  check("the row is on screen between the bars", after.inBand, after);
  check("the panel closed and focus is on the row", !after.panel && after.focused, after);
});

await run("skills panel by keyboard (1291×808)", DESKTOP, async (tab) => {
  await tab.go("#skills");
  await tab.key("Tab"); // keyboard modality, so a script focus counts as :focus-visible
  await tab.evaluate(`${SKILL("Python")}.focus()`);
  await sleep(250);
  check("a focused row opens its panel", await tab.evaluate(`!!${PANEL}`));
  await tab.key("Tab");
  check(
    "Tab goes on into the panel's first project",
    await tab.evaluate(`document.activeElement.matches("[data-skill-panel] button")`),
  );
  await tab.key("Escape");
  const esc = await tab.evaluate(
    `({ panel: !!${PANEL}, row: document.activeElement === ${SKILL("Python")} })`,
  );
  check("Esc closes the panel and keeps focus on its row", !esc.panel && esc.row, esc);
  await tab.key("Tab"); // Tab made the next focus, like a user coming back to the row
  await tab.evaluate(`${SKILL("Python")}.focus()`);
  await sleep(250);
  await tab.key("Tab");
  const title = await tab.evaluate(`(${projName})(document.activeElement)`);
  await tab.key("Enter");
  await sleep(1500);
  const after = await tab.evaluate(LANDED(title));
  check(
    "Enter on a project selects its row, opening nothing",
    after.named && !after.detail && !/\/projects\//.test(after.path),
    after,
  );
});

// Tab follows the j/k selection: the selected row has real focus, so the next Tab goes on from
// it, and a row that takes focus by Tab becomes the selection.
await run("focus follows the j/k selection and the other way (1291×808)", DESKTOP, async (tab) => {
  await tab.go("#projects");
  await tab.key("j");
  const at = () =>
    tab.evaluate(`(() => { const a = document.activeElement, cur = document.querySelector('[data-row][aria-current="true"]');
      return { focused: a.dataset.row ?? null, current: cur ? cur.dataset.row : null }; })()`);
  const first = await at();
  check(
    "j puts focus on the selected project row",
    first.focused === "0" && first.current === "0",
    first,
  );
  await tab.key("Tab");
  const next = await at();
  check(
    "Tab goes on to the next row, which becomes the selection",
    next.focused === "1" && next.current === "1",
    next,
  );
  await tab.key("j");
  const down = await at();
  check("and j carries on from there", down.focused === "2" && down.current === "2", down);
});

// Leaving a project hands focus to its row (landOnList). A section key pressed right after
// must win: the active section is the one jumped to, and the page stays there.
await run(
  "leaving a project, then a section key, keeps the jump (1291×808)",
  DESKTOP,
  async (tab) => {
    await tab.go("#projects");
    await tab.key("j");
    await tab.key("Enter");
    await sleep(1200);
    check("a project is open", await tab.evaluate(`/\\/projects\\//.test(location.pathname)`));
    await tab.key("Escape");
    await tab.key("3");
    await sleep(1800);
    const st =
      await tab.evaluate(`({ nav: document.querySelector('nav [data-key][aria-current="true"]')?.dataset.key,
    sec: document.querySelector("#skills")?.getBoundingClientRect().top ?? null, y: scrollY,
    path: location.pathname, focus: document.activeElement.dataset.row ?? document.activeElement.tagName })`);
    // sec is null when #skills isn't on the page: this case once threw there under load
    // (2026-11-21) and didn't reproduce since (2026-12-06), so it now reports where it was.
    check(
      "skills is the active section and on screen",
      st.nav === "3" && st.sec !== null && st.sec < 200,
      st,
    );
  },
);

// NAV-01: a section key from a project lands on that section's heading (focus included) and
// stays there: focus on the project's row, off screen, used to pull the page back to the list.
// Only Esc and Back/Forward put focus on the row.
for (const [label, path, fromList] of [
  ["deep-linked project", "projects/crapos/", false],
  ["a project opened from the list", "#projects", true],
]) {
  for (const n of ["2", "3"])
    await run(
      `${n} from ${label} lands on the section heading (1291×808)`,
      DESKTOP,
      async (tab) => {
        await tab.go(path);
        if (fromList) {
          await tab.click(`document.querySelector('[data-row="2"]')`, 30);
          await sleep(1000);
        }
        check(
          "a project is open",
          await tab.evaluate(
            `/\\/projects\\//.test(location.pathname) && !!document.querySelector('[data-detail-title]')`,
          ),
        );
        await tab.key(n);
        await sleep(1800);
        const st = await tab.evaluate(`(() => { const a = document.activeElement;
          return { nav: document.querySelector('nav [data-key][aria-current="true"]')?.dataset.key,
            focus: a.tagName + (a.dataset.row != null ? " row " + a.dataset.row : "") + " in sec " + (a.closest("[data-sec]")?.dataset.sec ?? "-"),
            secTop: Math.round(document.querySelector('[data-sec="${n}"]').getBoundingClientRect().top) }; })()`);
        check(
          `${n} lands on section ${n}: active in the nav, parked under it, its heading focused`,
          st.nav === n && st.secTop > 0 && st.secTop < 200 && st.focus === `H2 in sec ${n}`,
          st,
        );
      },
    );
}

// Leaving a project for the top of the page (h, 1, the ~/danny link) has a heading to focus too:
// the hero's. And a plain click on a nav link used to keep focus on the link itself; it lands on
// the target section's heading, as the keys do.
for (const [how, act] of [
  ["h", (tab) => tab.key("h")],
  ["a click on ~/danny", (tab) => tab.click(`document.querySelector('nav [data-key="h"]')`, 30)],
  ["a click on ~/projects", (tab) => tab.click(`document.querySelector('nav [data-key="1"]')`, 30)],
  ["a click on ~/skills", (tab) => tab.click(`document.querySelector('nav [data-key="3"]')`, 30)],
])
  await run(`${how} from a project focuses the target heading (1291×808)`, DESKTOP, async (tab) => {
    await tab.go("projects/crapos/");
    await act(tab);
    await sleep(1800);
    const st = await tab.evaluate(`(() => { const a = document.activeElement;
        return { tag: a.tagName, head: a.hasAttribute("data-head"),
          sec: a.closest("[data-sec]")?.dataset.sec ?? "-", path: location.pathname + location.hash }; })()`);
    const want = how.includes("projects")
      ? { tag: "H2", sec: "1" }
      : how.includes("skills")
        ? { tag: "H2", sec: "3" }
        : { tag: "H1", head: true };
    check(
      "focus is on the target section's heading",
      st.tag === want.tag && (want.sec ? st.sec === want.sec : st.head),
      st,
    );
  });

// A key the page declines is the browser's, and must not drop focus: ↑ on a project page has
// no job, so a focused [esc] button keeps its focus (it used to be blurred to <body>).
await run("a declined key keeps focus on a project page (1291×808)", DESKTOP, async (tab) => {
  await tab.go("projects/crapos/");
  await tab.evaluate(`document.querySelector('[data-key="Escape"]').focus()`);
  const at = () =>
    tab.evaluate(`document.activeElement.dataset.key ?? document.activeElement.tagName`);
  const before = await at();
  await tab.key("ArrowUp");
  await tab.key("ArrowDown");
  const after = await at();
  check("focus stays on the back button after ↑ and ↓", before === "Escape" && after === "Escape", {
    before,
    after,
  });
});

// Shift+Tab is the browser's inside the embedded shell (Tab completes): it leaves the prompt
// backwards instead of being swallowed.
await run("Shift+Tab leaves the embedded shell's prompt (1291×808)", DESKTOP, async (tab) => {
  await tab.go("#home");
  await tab.key("`");
  await sleep(500);
  const inPrompt = () =>
    tab.evaluate(
      `document.activeElement === document.querySelector('[aria-label="embedded shell"] input')`,
    );
  const before = await inPrompt();
  await tab.key("Tab");
  const afterTab = await inPrompt();
  await tab.key("Tab", 8);
  const afterShift = await inPrompt();
  check("Tab keeps the prompt, Shift+Tab leaves it", before && afterTab && !afterShift, {
    before,
    afterTab,
    afterShift,
  });
});

// An address that names a project beats the terminal mode the session last used (the boot
// script and hydration both), for the real path and for the old #projects/<slug> link.
for (const path of ["projects/crapos/", "#projects/crapos"])
  await run(
    `${path} opens in the gui though the session is in terminal mode (1291×808)`,
    DESKTOP,
    async (tab) => {
      await tab.go("projects/recall/");
      await tab.evaluate(`sessionStorage.setItem("danny-mode", "term")`);
      await tab.go(path);
      const st = await tab.evaluate(`({ mode: document.querySelector("[data-mode]")?.dataset.mode,
      title: document.querySelector("[data-detail-title]")?.textContent.trim() ?? null,
      hidden: document.documentElement.classList.contains("boot-term"),
      path: location.pathname })`);
      check(
        "the project shows in the gui",
        st.mode === "gui" && !!st.title && !st.hidden && st.path.endsWith("/projects/crapos/"),
        st,
      );
    },
  );

// The boot script's "is this a project?" uses the real slugs, as the app does: a mistyped or
// removed one with the terminal saved hides the gui (boot-term) until the terminal mounts, instead
// of flashing the gui first. The boot script is read from the page and run with a fake address.
await run(
  "the boot script treats only real project slugs as projects (1291×808)",
  DESKTOP,
  async (tab) => {
    await tab.go("#home");
    await tab.evaluate(`sessionStorage.setItem("danny-mode", "term")`);
    const boot = (hash, path = "/Portfolio/") =>
      tab.evaluate(`(() => {
      const src = [...document.scripts].map((s) => s.textContent).find((t) => t.includes("IS_PROJECT"));
      const h = document.documentElement;
      h.classList.remove("boot-term");
      new Function("location", src)({ pathname: ${JSON.stringify(path)}, hash: ${JSON.stringify(hash)}, search: "" });
      const on = h.classList.contains("boot-term");
      h.classList.remove("boot-term");
      return on;
    })()`);
    const slug = await tab.evaluate(
      `document.querySelector("[data-row]").getAttribute("href").split("/").filter(Boolean).pop()`,
    );
    check(
      "a mistyped #projects/<slug> hides the gui for the terminal",
      (await boot("#projects/nope")) === true,
    );
    check(
      "a mistyped project path does too",
      (await boot("", "/Portfolio/projects/nope/")) === true,
    );
    check("a real slug does not", (await boot(`#projects/${slug}`)) === false, { slug });
    check(
      "a real project path does not",
      (await boot("", `/Portfolio/projects/${slug}/`)) === false,
    );
  },
);

// A popup holds the page still: a wheel over its scrim moved the page behind it (it only looked
// inert), and Tab left the dialog for the browser's own chrome and came back in.
await run("a popup holds the page still and keeps Tab inside (1291×808)", DESKTOP, async (tab) => {
  await tab.go("#home");
  const wheel = async () => {
    await tab.send("Input.dispatchMouseEvent", {
      type: "mouseWheel",
      x: 40,
      y: 400,
      deltaX: 0,
      deltaY: 500,
    });
    await sleep(500);
  };
  const y = () => tab.evaluate("Math.round(scrollY)");
  // The bars are sticky/fixed: where they and the page's content sit while a popup is open.
  const look = () =>
    tab.evaluate(`({ y: Math.round(scrollY),
      nav: Math.round(document.querySelector("nav").getBoundingClientRect().top),
      foot: Math.round(document.querySelector("footer").getBoundingClientRect().bottom),
      sec: Math.round(document.querySelector('[data-sec="1"]').getBoundingClientRect().top),
      vis: getComputedStyle(document.querySelector("nav")).visibility,
      h: innerHeight })`);
  await wheel();
  const free = await y();
  check("the page scrolls by wheel with no popup open", free > 100, { free });
  const at = await look();
  await tab.key("?");
  await sleep(400);
  const held = await tab.evaluate(`document.documentElement.classList.contains("popup-lock")`);
  const under = await look();
  check(
    "from a scrolled page, opening a popup moves nothing: the bars stay put, the content too",
    held &&
      under.y === at.y &&
      under.sec === at.sec &&
      under.nav === 0 &&
      Math.abs(under.foot - under.h) <= 1 &&
      under.vis === "visible",
    { held, at, under },
  );
  await wheel();
  const after = await look();
  check("a wheel over the scrim doesn't scroll the page", after.y === under.y, { under, after });
  // Tab and Shift+Tab (8 = shift) wrap inside the dialog, however many times.
  const inside = () => tab.evaluate(`!!document.activeElement.closest('[role="dialog"]')`);
  let stayed = true;
  for (let i = 0; i < 6; i++) {
    await tab.key("Tab");
    stayed = stayed && (await inside());
  }
  const forward = stayed;
  await tab.evaluate(`document.querySelector('[role="dialog"]').focus()`);
  for (let i = 0; i < 3; i++) {
    await tab.key("Tab", 8);
    stayed = stayed && (await inside());
  }
  check("Tab and Shift+Tab stay in the dialog", forward && stayed, { forward, stayed });
  await tab.key("Escape");
  await sleep(400);
  const released = await tab.evaluate(`!document.documentElement.classList.contains("popup-lock")`);
  await wheel();
  check("closing it lets the page scroll again", released && (await y()) > under.y, { released });
});

// A11Y-01: a project row's accessible name while its section types in. The frame blanks its
// text to spaces when it starts, so a name taken from the text read as nothing (and a focused row
// was blanked too). Rows carry a fixed aria-label, and focus starting the type-in leaves the
// focused row's text alone. Read from Chrome's accessibility tree, not from the DOM.
await run(
  "project rows keep their name while the section types in (1291×808)",
  DESKTOP,
  async (tab) => {
    await tab.go("#home");
    const waiting = await tab.evaluate(`document.querySelector('[data-sec="1"]').dataset.fx`);
    const nameOf = async (row) => {
      const { result } = await tab.send("Runtime.evaluate", {
        expression: `document.querySelector('[data-row="${row}"]')`,
      });
      const ax = await tab.send("Accessibility.getPartialAXTree", {
        objectId: result.result.objectId,
        fetchRelatives: false,
      });
      return ax.result.nodes.find((n) => !n.ignored)?.name?.value ?? null;
    };
    await tab.send("Accessibility.enable");
    const last = await tab.evaluate(`document.querySelectorAll("[data-row]").length - 1`);
    // Focus starts the section (its frame is still waiting), and the focused row is read at once.
    const snap = `({ text: document.querySelector('[data-row="${last}"]').textContent,
        others: document.querySelector('[data-row="0"]').textContent,
        started: document.querySelector('[data-sec="1"]').dataset.fx !== "pending" })`;
    // Focus and the first read share one task, so the other rows can't have typed back in yet.
    const now = await tab.evaluate(
      `(() => { document.querySelector('[data-row="${last}"]').focus(); return ${snap}; })()`,
    );
    const focused = await nameOf(last);
    const read = () => tab.evaluate(snap);
    const text = now.text;
    const other = await nameOf(0);
    await sleep(150);
    const later = await read();
    const want = (n) =>
      tab.evaluate(`(() => { const r = document.querySelector('[data-row="${n}"]');
      return r.getAttribute("aria-label"); })()`);
    check("the section was waiting before focus", waiting === "pending", { waiting });
    check(
      "the focused row's name is its fixed label, in full, at once",
      focused === (await want(last)) && /project \d+ of \d+$/.test(focused ?? ""),
      { focused },
    );
    // WCAG 2.5.3: the name starts with the row's visible number and carries its title.
    const shownTitle = await tab.evaluate(
      `document.querySelector('[data-row="${last}"] span:nth-child(2)').textContent`,
    );
    check(
      "and it starts with the row's visible number and contains its title",
      focused.startsWith(text.slice(0, 2) + " ") && focused.includes(shownTitle),
      { focused, text, shownTitle },
    );
    // The premise: the type-in has started and blanked the other rows, so a name from their text
    // would be spaces; the focused row's own text never was.
    check(
      "the type-in had started and was blanking the other rows",
      now.started && now.others.trim() === "",
      now,
    );
    check(
      "while the focused row's text was never blanked",
      text.trim().length > 10 &&
        // the trailing arrow turns into ↲ once the row is selected: compare the rest
        later.text.slice(0, -1) === text.slice(0, -1),
      { text, later: later.text },
    );
    check("another row has its name while the rows type in", other === (await want(0)), { other });
  },
);

// NAV-02: project rows, the nav's section links and a project page's back/prev/next are real
// links (<a href>): the export has the addresses with scripts off, a plain click is the app's
// (no page load, no hash written), a modified click is left to the browser.
await run("rows, nav and project buttons are real links (1291×808)", DESKTOP, async (tab) => {
  const html = (path) => readFileSync(join(OUT, path), "utf8");
  const home = html("index.html"),
    page = html("projects/crapos/index.html");
  const hrefs = (src) => [...src.matchAll(/<a [^>]*href="([^"]+)"/g)].map((m) => m[1]);
  const homeLinks = hrefs(home),
    pageLinks = hrefs(page);
  check(
    "the exported home page links every project row and the section links, with no script",
    homeLinks.filter((h) => /\/projects\/[\w-]+\/$/.test(h)).length >= 10 &&
      ["#projects", "#experience", "#skills"].every((h) => homeLinks.includes(BASE + h)),
    { sample: homeLinks.slice(0, 8) },
  );
  check(
    "and a project page links back and the neighbouring projects",
    pageLinks.includes(BASE + "#projects") &&
      pageLinks.filter((h) => /\/projects\/[\w-]+\/$/.test(h)).length >= 2,
    { pageLinks: pageLinks.slice(0, 8) },
  );
  await tab.go("#home");
  // Record what the app did with each click, then stop the browser following it.
  await tab.evaluate(`window.__seen = [];
    window.addEventListener("click", (e) => { __seen.push(e.defaultPrevented); e.preventDefault(); })`);
  const click = (sel, init) =>
    tab.evaluate(`document.querySelector(${JSON.stringify(sel)}).dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...${JSON.stringify(init)} }))`);
  const at0 = await tab.evaluate("location.pathname + location.hash");
  await click('nav a[data-key="2"]', { ctrlKey: true });
  await click('[data-row="1"]', { metaKey: true });
  await click('[data-row="1"]', { shiftKey: true });
  await sleep(500);
  const mod = await tab.evaluate(
    `({ seen: __seen, path: location.pathname + location.hash, open: !!document.querySelector("[data-detail-title]") })`,
  );
  check(
    "modified clicks are left to the browser (not handled, nothing opens or scrolls)",
    mod.seen.length === 3 && mod.seen.every((x) => x === false) && !mod.open && mod.path === at0,
    mod,
  );
  await tab.click(navButton("experience"));
  await sleep(1200);
  const jumped = await tab.evaluate(
    `({ hash: location.hash, top: Math.round(document.querySelector('[data-sec="2"]').getBoundingClientRect().top) })`,
  );
  check(
    "a plain click on a section link scrolls there in the app and leaves the hash alone",
    jumped.hash === "#" + at0.split("#")[1] && jumped.top < 200,
    jumped,
  );
  // Hover: a row is no text link (no underline), a section link keeps its underline.
  await tab.go("#projects");
  const look = async (sel) => {
    const at = await tab.evaluate(
      `(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.x + 30, y: r.y + r.height / 2 }; })()`,
    );
    await tab.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...at });
    await sleep(150);
    return tab.evaluate(
      `getComputedStyle(document.querySelector(${JSON.stringify(sel)})).textDecorationLine`,
    );
  };
  const row = await look('[data-row="2"]'),
    link = await look('nav a[data-key="3"]');
  check(
    "hovering a row doesn't underline it, a nav link still does",
    row === "none" && link === "underline",
    {
      row,
      link,
    },
  );
  // Enter on a focused row opens it, as it did on the button.
  await tab.evaluate(`document.querySelector('[data-row="2"]').focus()`);
  await tab.key("Enter");
  await sleep(1000);
  check(
    "Enter on a focused row opens the project",
    await tab.evaluate(
      `/\\/projects\\//.test(location.pathname) && !!document.querySelector("[data-detail-title]")`,
    ),
  );
  await tab.evaluate(`document.querySelector('a[data-key="ArrowRight"]').focus()`);
  const before = await tab.evaluate("location.pathname");
  await tab.key("Enter");
  await sleep(800);
  check(
    "Enter on the next link steps to the next project in the app",
    (await tab.evaluate("location.pathname")) !== before &&
      (await tab.evaluate("history.length")) > 1,
  );
});

// Space presses only the app's own links: on any other link (the bottom bar's resume, github, mail)
// it stays the browser's, which does nothing to a link.
await run("Space on another link isn't pressed (1291×808)", DESKTOP, async (tab) => {
  await tab.go("#home");
  await tab.evaluate(`window.__clicks = [];
    window.addEventListener("click", (e) => { __clicks.push(e.isTrusted); e.preventDefault(); }, true);
    document.querySelector('footer a[data-key="r"]').focus()`);
  await tab.key(" ");
  await sleep(300);
  const st = await tab.evaluate(
    `({ clicks: __clicks, on: document.activeElement.dataset.key ?? null })`,
  );
  check(
    "focus was on the resume link and Space made no click on it",
    st.on === "r" && st.clicks.length === 0,
    st,
  );
});

// Space presses a row the j/k selection (and so focus) is on, as it did while rows were buttons;
// as a link it would have scrolled the page.
await run("Space on the selected project row opens it (1291×808)", DESKTOP, async (tab) => {
  await tab.go("#projects");
  await tab.key("j");
  const row = await tab.evaluate(`document.activeElement.dataset.row ?? null`);
  await tab.key(" ");
  await sleep(1000);
  check(
    "the focused row opens",
    row === "0" &&
      (await tab.evaluate(
        `/\\/projects\\//.test(location.pathname) && !!document.querySelector("[data-detail-title]")`,
      )),
    { row },
  );
});

// Back/Forward still put the list back where it was, with focus on the row that was opened.
await run(
  "Back and Forward restore the list position and the row (1291×808)",
  DESKTOP,
  async (tab) => {
    await tab.go("#projects");
    await tab.gesture(120);
    await sleep(600);
    const y0 = await tab.evaluate("Math.round(scrollY)");
    await tab.click(`document.querySelector('[data-row="1"]')`, 30);
    await sleep(1200);
    check("a project is open", await tab.evaluate(`/\\/projects\\//.test(location.pathname)`));
    await tab.evaluate("history.back()");
    await sleep(1500);
    const back = await tab.evaluate(
      `({ y: Math.round(scrollY), focus: document.activeElement.dataset.row ?? document.activeElement.tagName })`,
    );
    check(
      "Back: the list position returns and the opened row has focus",
      Math.abs(back.y - y0) <= 2 && back.focus === "1",
      { y0, back },
    );
    await tab.evaluate("history.forward()");
    await sleep(1200);
    check(
      "Forward reopens the project",
      await tab.evaluate(`!!document.querySelector('[data-detail-title]')`),
    );
    await tab.key("Escape");
    await sleep(1500);
    const esc = await tab.evaluate(
      `({ y: Math.round(scrollY), focus: document.activeElement.dataset.row ?? document.activeElement.tagName })`,
    );
    check("Esc: the same position and row", Math.abs(esc.y - y0) <= 2 && esc.focus === "1", {
      y0,
      esc,
    });
  },
);

// A mouse press focuses the row, which becomes the selection and scrolls into view (ensureVisible,
// smooth): the page moving under a pressed button must not lose the click.
await run(
  "a click on a row half under the bottom bar opens it (1291×808)",
  DESKTOP,
  async (tab) => {
    await tab.go("#projects");
    await tab.evaluate(`(() => { const r = document.querySelector('[data-row="3"]');
    scrollTo(0, scrollY + r.getBoundingClientRect().top - (innerHeight - 38 - 14)); })()`);
    await sleep(600);
    const vis =
      await tab.evaluate(`(() => { const r = document.querySelector('[data-row="3"]').getBoundingClientRect();
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), h: innerHeight }; })()`);
    check(
      "the row sits half under the bottom bar",
      vis.top < vis.h - 38 && vis.bottom > vis.h - 38,
      vis,
    );
    // The visible sliver of the row, above the bar, pressed and held a moment like a real click.
    const pt =
      await tab.evaluate(`(() => { const r = document.querySelector('[data-row="3"]').getBoundingClientRect();
      return { x: r.x + 40, y: r.y + 6 }; })()`);
    const mouse = (type, buttons) =>
      tab.send("Input.dispatchMouseEvent", { type, ...pt, button: "left", buttons, clickCount: 1 });
    await mouse("mouseMoved", 0);
    await mouse("mousePressed", 1);
    await sleep(150);
    await mouse("mouseReleased", 0);
    await sleep(1500);
    const path = await tab.evaluate(`location.pathname`);
    check("the project opens", /\/projects\//.test(path), { vis, path });
  },
);

// A press whose release never arrives (a context menu, alt-tab) must not leave the page unable to
// scroll the j/k selection into view.
await run("a press with no release doesn't stop j/k scrolling (1291×808)", DESKTOP, async (tab) => {
  await tab.go("#projects");
  const at = { x: 8, y: 300 };
  await tab.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...at });
  await tab.send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    ...at,
    button: "left",
    buttons: 1,
    clickCount: 1,
  });
  await tab.key("j");
  // The selected row goes off the top; the next j must bring its neighbour back.
  await tab.evaluate(`scrollTo(0, scrollY + 220)`);
  await sleep(300);
  await tab.key("j");
  await sleep(800);
  const r =
    await tab.evaluate(`(() => { const row = document.querySelector('[data-row][aria-current="true"]'), b = row?.getBoundingClientRect();
    return { row: row?.dataset.row ?? null, top: Math.round(b?.top), bottom: Math.round(b?.bottom), limit: innerHeight - 38, y: scrollY }; })()`);
  check("the selected row is on screen above the bar", r.top >= 0 && r.bottom <= r.limit, r);
  await tab.send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    ...at,
    button: "left",
    buttons: 0,
    clickCount: 1,
  });
});

// The skill selection and where focus is, for the skill cases.
const SKILL_STATE = `(() => { const a = document.activeElement, cur = document.querySelector('[data-skillrow][aria-current="true"]');
  return { focused: a.dataset?.skillrow ?? null, current: cur ? cur.dataset.skillrow : null,
    heading: a.matches("[data-sec] > h2"), inPanel: !!a.closest("[data-skill-panel]"),
    panel: document.querySelector("[data-skill-panel]")?.parentElement.dataset.skill ?? null,
    stops: document.querySelectorAll('[data-skillrow][tabindex="0"]').length }; })()`;

await run("skills are j/k stops with a panel you can walk (1291×808)", DESKTOP, async (tab) => {
  await tab.go("#skills");
  const row = () => tab.evaluate(SKILL_STATE);
  for (let i = 0; i < 3; i++) await tab.key("j");
  const third = await row();
  check(
    "j walks into the skills: the row is selected and focused",
    third.focused === "2" && third.current === "2",
    third,
  );
  check(
    "its panel shows with it, and the list is one Tab stop",
    third.panel === "Python" && third.stops === 1,
    third,
  );
  await tab.key("Enter");
  const inPanel = () =>
    tab.evaluate(`(() => { const a = document.activeElement, btns = [...document.querySelectorAll("[data-skill-panel] button")];
      return { in: a.matches("[data-skill-panel] button"), at: btns.indexOf(a), n: btns.length }; })()`);
  const entered = await inPanel();
  check(
    "Enter goes into the panel's first project",
    entered.in && entered.at === 0 && entered.n > 1,
    entered,
  );
  await tab.key("j");
  check("j moves to the next project", (await inPanel()).at === 1);
  await tab.key("ArrowUp");
  check("↑ moves back", (await inPanel()).at === 0);
  await tab.key("k");
  check("k wraps to the last", (await inPanel()).at === entered.n - 1);
  await tab.key("Escape");
  const out = await row();
  check(
    "Esc comes back to the skill and puts the panel away",
    out.focused === "2" && out.current === "2" && out.panel === null,
    out,
  );
  await tab.key("Enter");
  check("Enter goes back in", (await inPanel()).in);
  const title = await tab.evaluate(`(${projName})(document.activeElement)`);
  await tab.key("Enter");
  await sleep(1500);
  const after = await tab.evaluate(LANDED(title));
  check(
    "Enter on a project selects its row, opening nothing",
    after.named && !after.detail && !/\/projects\//.test(after.path),
    after,
  );
  await tab.key("j");
  check(
    "and j carries on in the projects",
    (await tab.evaluate(`document.activeElement.dataset.row`)) !== null,
  );
});

await run(
  "skills: Tab onto a row selects it, Tab leaves its panel, a second Esc clears (1291×808)",
  DESKTOP,
  async (tab) => {
    await tab.go("#skills");
    await tab.evaluate(`document.querySelector("#skills h2").focus()`);
    await tab.key("Tab");
    const first = await tab.evaluate(SKILL_STATE);
    check(
      "Tab from the heading lands on the first skill, selected, its panel showing",
      first.focused === "0" && first.current === "0" && first.panel === "JavaScript",
      first,
    );
    let tabs = 0,
      st = first;
    while (tabs < 40 && (st.focused !== null || st.inPanel)) {
      await tab.key("Tab");
      tabs++;
      st = await tab.evaluate(SKILL_STATE);
    }
    check(
      "Tab walks through the panel and out of it, with no trap",
      tabs < 40 && st.panel === null && !st.inPanel,
      { tabs, st },
    );

    await tab.go("#skills");
    await tab.key("j");
    await tab.key("Escape");
    const hidden = await tab.evaluate(SKILL_STATE);
    check(
      "Esc hides the panel and keeps the skill selected and focused",
      hidden.panel === null && hidden.focused === "0" && hidden.current === "0",
      hidden,
    );
    await tab.key("Escape");
    const cleared = await tab.evaluate(SKILL_STATE);
    check(
      "a second Esc clears the selection and focus goes to the heading with it",
      cleared.current === null && cleared.focused === null && cleared.heading,
      cleared,
    );
  },
);

await run(
  "skills with shortcuts off: arrows and Enter work, j/k don't (1291×808)",
  DESKTOP,
  async (tab) => {
    await tab.go("#skills");
    await tab.evaluate(`localStorage.setItem("danny-keys", "off")`);
    await tab.go("#skills");
    await tab.key("j");
    check("j does nothing", (await tab.evaluate(SKILL_STATE)).current === null);
    await tab.key("ArrowRight");
    const sel = await tab.evaluate(SKILL_STATE);
    check("→ still selects the first skill", sel.focused === "0" && sel.current === "0", sel);
    await tab.key("Enter");
    const at = () =>
      tab.evaluate(
        `[...document.querySelectorAll("[data-skill-panel] button")].indexOf(document.activeElement)`,
      );
    check("Enter goes into its panel", (await at()) === 0);
    await tab.key("ArrowDown");
    check("↓ moves to the next project", (await at()) === 1);
    await tab.key("j");
    check("j doesn't", (await at()) === 1);
    await tab.key("Escape");
    check("Esc comes back to the skill", (await tab.evaluate(SKILL_STATE)).focused === "0");
  },
);

await run(
  "skills panel tap jumps to a project (390×844, touch)",
  { width: 390, height: 844, mobile: true },
  async (tab) => {
    await tab.go("#skills");
    const y0 = await tab.evaluate(`scrollY`);
    await tab.tap(SKILL("Python"));
    await sleep(300);
    const open = await tab.evaluate(`(() => {
    const p = ${PANEL}; if (!p) return null;
    const r = p.getBoundingClientRect(), cs = getComputedStyle(document.documentElement);
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), vw: innerWidth,
      nav: parseFloat(cs.getPropertyValue("--nav-h")), bar: parseFloat(cs.getPropertyValue("--bar-h")), y: scrollY, buttons: p.querySelectorAll("button").length };
  })()`);
    check(
      "tapping a skill opens its panel without moving the page",
      open && open.buttons > 0 && open.y === y0,
      { open, y0 },
    );
    check(
      "the panel sits between the bars and inside the width",
      open &&
        open.top >= open.nav &&
        open.bottom <= 844 - open.bar &&
        open.left >= 0 &&
        open.right <= open.vw,
      open,
    );
    await tab.tap(`document.querySelector("#skills [data-skill-label]")`);
    await sleep(200);
    check("a tap elsewhere puts it away", !(await tab.evaluate(`!!${PANEL}`)));
    await tab.tap(SKILL("Python"));
    await sleep(300);
    const title = await tab.evaluate(
      `(${projName})(document.querySelector("#skills [data-skill-panel] button"))`,
    );
    await tab.tap(`document.querySelector("#skills [data-skill-panel] button")`);
    await sleep(1500);
    const after = await tab.evaluate(LANDED(title));
    check(
      "tapping a project selects its row, opening nothing",
      after.named && !after.detail && !/\/projects\//.test(after.path),
      after,
    );
    check("the row is on screen between the bars", after.inBand, after);
  },
);

// The resume page: a viewer that draws public/Danny_s_Resume.pdf with pdf.js (a worker, a
// canvas, a selectable text layer, the file's links laid over it) and the controls of a
// basic reader. `d` and `p` aren't sent here (a download and a print dialog); the key
// decisions are pinned by test/resumeKeys.test.mjs.
// An expression that gives the dark-pixel count of each page's canvas, as an array.
const INKS = `[...document.querySelectorAll("[data-page]")].map((p) => { const c = p.querySelector("canvas"); if (!c) return 0;
  const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] < 100 && d[i + 3] > 0) n++; return n; })`;
// The served PDF's page count, read from the file itself (not from the viewer under test): a page
// object is `/Type /Page` (not `/Pages`), in plain text or inside an inflated object stream.
const PDF_PAGES = (() => {
  const raw = readFileSync(join(OUT, "Danny_s_Resume.pdf")).toString("latin1");
  let text = raw;
  for (const m of raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    try {
      text += inflateSync(Buffer.from(m[1], "latin1")).toString("latin1");
    } catch {
      // not a Flate stream: nothing to read
    }
  }
  return (text.match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length;
})();
const RESUME = {
  // Dark pixels on the first page's canvas: it is drawn, not blank.
  ink: `(() => (${INKS})[0] ?? 0)()`,
  inks: INKS,
  zoom: `document.querySelector("output").textContent.trim()`,
  pageW: `Math.round(document.querySelector("[data-page]").getBoundingClientRect().width)`,
  text: `document.querySelector("[data-page]").innerText`,
};
await run("the resume link leads to the viewer, in a new tab (1291×808)", DESKTOP, async (tab) => {
  await tab.go("#home");
  const a = await tab.evaluate(`(() => { const a = document.querySelector('footer a[data-key="r"]');
    return { href: new URL(a.href).pathname, target: a.target, rel: a.rel }; })()`);
  check(
    "resume ↗ is the viewer page, opened in a new tab that keeps its opener",
    a.href === "/Portfolio/resume/" && a.target === "_blank" && a.rel.includes("opener"),
    a,
  );
});

await run("resume page draws the pdf (1291×808)", DESKTOP, async (tab) => {
  await tab.go("resume/", 4000);
  // Every page of the file is drawn, and has ink (the file has one page today, but the check
  // doesn't depend on that).
  const inks = await tab.evaluate(RESUME.inks);
  check(
    "every page of the PDF is drawn, with ink on it",
    PDF_PAGES >= 1 && inks.length === PDF_PAGES && inks.every((n) => n > 5000),
    { PDF_PAGES, inks },
  );
  const text = await tab.evaluate(RESUME.text);
  check(
    "its text is selectable (a text layer)",
    text.includes("Danny Hu") && text.includes("IESO"),
    {
      text: text.slice(0, 80),
    },
  );
  check(
    "the text carries no email address or phone number",
    !/[\w.+-]+@[\w-]+\.[a-z]{2,}|\b\d{3}-\d{4}\b|\(\d{3}\)|\b\d{3}[.\s]\d{3}[.\s]\d{4}\b|\+1[\s.-]?\d{3}|(?<!\d)\d{10}(?!\d)/i.test(
      text,
    ),
  );
  check("it opens at its printed size", (await tab.evaluate(RESUME.zoom)) === "100%", {
    zoom: await tab.evaluate(RESUME.zoom),
  });
  // The file's GitHub link sits over the header and is what a click would hit.
  const link = await tab.evaluate(`(() => {
    const a = document.querySelector('[data-page] a[href="https://github.com/Danh295"]');
    if (!a) return null;
    const r = a.getBoundingClientRect(), p = document.querySelector("[data-page]").getBoundingClientRect();
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return { hit: hit === a, fromTop: Math.round(r.top - p.top), pageH: Math.round(p.height),
      blank: a.target === "_blank" && a.rel.includes("noreferrer") };
  })()`);
  check(
    "the GitHub link is in the header, on top, and opens in a new tab",
    link && link.hit && link.fromTop < link.pageH * 0.12 && link.blank,
    link,
  );
  const dl = await tab.evaluate(`(() => { const a = document.querySelector("a[download]");
    return { href: a.getAttribute("href"), name: a.getAttribute("download") }; })()`);
  check(
    "download offers the file under a clean name",
    dl.href.endsWith("/Danny_s_Resume.pdf") && dl.name === "Danny_Hu_Resume.pdf",
    dl,
  );
  const home = await tab.evaluate(
    `document.querySelector('a[href$="/Portfolio/"], a[href="/"]')?.textContent`,
  );
  check("cd ~ leads home", home && home.includes("cd ~"), { home });
});

// RES-01: the PDF file is one click away whether or not it can be drawn, and a visitor with no
// scripts is told what to do (the export is read straight from out/, no browser needed).
await run("resume page links the file itself (1291×808)", DESKTOP, async (tab) => {
  const src = readFileSync(join(OUT, "resume/index.html"), "utf8");
  check(
    "the export has the open-pdf link and a <noscript> pointing at the file",
    /<a [^>]*href="[^"]*Danny_s_Resume\.pdf"[^>]*>open pdf/.test(src) &&
      /<noscript>[^]*drawn with javascript[^]*Danny_s_Resume\.pdf/.test(src),
  );
  await tab.go("resume/", 4000);
  const open = await tab.evaluate(`(() => { const a = [...document.querySelectorAll("header a")]
    .find((a) => a.textContent.includes("open pdf"));
    return a && { href: a.getAttribute("href"), target: a.target, rel: a.rel }; })()`);
  check(
    "open pdf is beside download, in a new tab, with no opener",
    open &&
      open.href.endsWith("/Danny_s_Resume.pdf") &&
      open.target === "_blank" &&
      open.rel.includes("noopener"),
    open,
  );
});

// RES-02: a text layer that fails must not leave the page blank: the drawn canvas still shows.
// The next stream pdf.js makes (the zoom redraw's text content, the operator list being cached
// from the first draw) is made to throw.
await run(
  "resume page shows the drawing when its text layer fails (1291×808)",
  DESKTOP,
  async (tab) => {
    await tab.go("resume/", 4000);
    const before = await tab.evaluate(RESUME.inks);
    await tab.evaluate(`(() => {
    const Real = window.ReadableStream;
    window.ReadableStream = function (...args) {
      if (window.__break) { window.__break = false; throw new Error("text layer broken on purpose"); }
      return Reflect.construct(Real, args, new.target ?? Real);
    };
    window.ReadableStream.prototype = Real.prototype;
    window.__canvas = document.querySelector("[data-page] canvas");
    window.__break = true;
  })()`);
    await tab.key("+");
    await sleep(1500);
    const inks = await tab.evaluate(RESUME.inks);
    const st =
      await tab.evaluate(`({ swapped: document.querySelector("[data-page] canvas") !== window.__canvas,
    broke: window.__break === false, note: !!document.querySelector("[data-page] p") })`);
    check(
      "the page is redrawn with ink though its text layer failed, and shows no failure note",
      st.broke &&
        st.swapped &&
        inks.length === before.length &&
        inks.every((n) => n > 5000) &&
        !st.note,
      { before, inks, st },
    );
  },
);

// RES-03: the resume and the 404 can switch the single-key shortcuts off (WCAG 2.1.4), the same
// saved choice the app's keys popup makes.
await run("resume page can turn the shortcuts off (1291×808)", DESKTOP, async (tab) => {
  await tab.go("resume/", 4000);
  const keys = () =>
    tab.evaluate(`({ attr: document.documentElement.dataset.keys,
      saved: localStorage.getItem("danny-keys"),
      label: document.querySelector('[data-action="keys"]')?.textContent.trim() })`);
  const z0 = await tab.evaluate(RESUME.zoom);
  await tab.click(`document.querySelector('[data-action="keys"]')`);
  await sleep(300);
  const off = await keys();
  await tab.evaluate("document.activeElement.blur()");
  await tab.key("+");
  await sleep(500);
  check(
    "it turns them off: saved, mirrored, and + no longer zooms",
    off.attr === "off" &&
      off.saved === "off" &&
      off.label === "keys: off" &&
      (await tab.evaluate(RESUME.zoom)) === z0,
    { off, z0 },
  );
  await tab.click(`document.querySelector('[data-action="keys"]')`);
  await sleep(300);
  check("and back on", (await keys()).saved === "on");
});

await run("404 can turn the shortcuts off (1291×808)", DESKTOP, async (tab) => {
  await tab.go("nope/", 2500);
  await tab.click(`document.querySelector('[data-action="keys"]')`);
  await sleep(300);
  const st = await tab.evaluate(
    `({ attr: document.documentElement.dataset.keys, saved: localStorage.getItem("danny-keys") })`,
  );
  check(
    "the choice is saved and applied (the egg's r goes quiet)",
    st.attr === "off" && st.saved === "off",
    st,
  );
});

await run("resume page zooms in steps (1291×808)", DESKTOP, async (tab) => {
  await tab.go("resume/", 4000);
  const w0 = await tab.evaluate(RESUME.pageW);
  await tab.key("+");
  await sleep(500);
  check("+ goes to 125%", (await tab.evaluate(RESUME.zoom)) === "125%", {
    zoom: await tab.evaluate(RESUME.zoom),
  });
  const w1 = await tab.evaluate(RESUME.pageW);
  check("and the page grew by a quarter", Math.abs(w1 - Math.round((w0 - 2) * 1.25) - 2) <= 2, {
    w0,
    w1,
  });
  check("still drawn after the redraw", (await tab.evaluate(RESUME.ink)) > 5000);
  await tab.key("-");
  await tab.key("-");
  check("- twice goes to 75%", (await tab.evaluate(RESUME.zoom)) === "75%", {
    zoom: await tab.evaluate(RESUME.zoom),
  });
  await tab.key("0");
  await sleep(300);
  const fit = await tab.evaluate(`(() => { const s = document.querySelector("main");
    return { page: ${RESUME.pageW}, room: s.clientWidth - 32, zoom: ${RESUME.zoom} }; })()`);
  check("0 fits the page to the width", Math.abs(fit.page - fit.room) <= 2, fit);
  // Shortcuts off: the same keys do nothing.
  await tab.evaluate(`localStorage.setItem("danny-keys", "off")`);
  await tab.go("resume/", 4000);
  await tab.key("+");
  await sleep(300);
  check("with shortcuts off + does nothing", (await tab.evaluate(RESUME.zoom)) === "100%");
  const btn = await tab.click(
    `[...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "zoom in")`,
  );
  await sleep(500);
  check("the zoom in button still works", btn && (await tab.evaluate(RESUME.zoom)) === "125%", {
    zoom: await tab.evaluate(RESUME.zoom),
  });
  await tab.evaluate(`localStorage.removeItem("danny-keys")`);
});

for (const size of [
  { width: 390, height: 844 },
  { width: 320, height: 640 },
]) {
  await run(
    `resume page fits a phone at ${size.width}px (${size.width}×${size.height}, touch)`,
    { ...size, mobile: true },
    async (tab) => {
      await tab.go("resume/", 4000);
      const st = await tab.evaluate(`(() => ({
        page: document.documentElement.scrollWidth - innerWidth,
        stage: document.querySelector("main").scrollWidth - document.querySelector("main").clientWidth,
        bar: document.querySelector("header").scrollWidth - document.querySelector("header").clientWidth,
        pageW: ${RESUME.pageW}, zoom: ${RESUME.zoom},
        labels: [...document.querySelectorAll("[data-hint],[data-keyhint]")].filter((e) => e.getClientRects().length).length,
      }))()`);
      check(
        "the page opens fitted to the width, nothing sideways",
        st.page <= 0 && st.stage <= 0,
        st,
      );
      check("the toolbar fits", st.bar <= 0, st);
      check("no key labels on a touch screen", st.labels === 0, st);
      check("it is drawn, with ink on it", (await tab.evaluate(RESUME.ink)) > 3000, {
        ink: await tab.evaluate(RESUME.ink),
      });
    },
  );
}

// Zoomed past the screen's width, the page has to pan from its own left edge. In a centred
// flex column the overflow is split over both sides and the left half can't be scrolled to.
await run(
  "resume page pans to its left edge when zoomed in (390×844, touch)",
  { width: 390, height: 844, mobile: true },
  async (tab) => {
    await tab.go("resume/", 4000);
    for (let i = 0; i < 6; i++) {
      await tab.tap(
        `[...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "zoom in")`,
      );
      await sleep(150);
    }
    await sleep(800);
    const st =
      await tab.evaluate(`(() => { const m = document.querySelector("main"); m.scrollLeft = 0;
      return { zoom: ${RESUME.zoom}, left: Math.round(document.querySelector("[data-page]").getBoundingClientRect().left),
        over: m.scrollWidth - m.clientWidth }; })()`);
    check("the page is wider than the screen", st.over > 0, st);
    check("and its left edge is on screen when scrolled to the start", st.left >= 0, st);
  },
);

// The toolbar: leave on the left, the file's name in the middle, the tools on the right.
const TOOLBAR = `(() => {
  const r = (el) => el.getBoundingClientRect();
  const bar = document.querySelector("header");
  const q = (a) => bar.querySelector('[data-action="' + a + '"]');
  const text = (el) => el.innerText.trim().replace(/\\s+/g, " ");
  const name = bar.querySelector("h1"), leave = q("leave"), tools = q("zoomOut").closest("div");
  return {
    leave: text(leave), leaveRight: Math.round(r(leave).right),
    nameLeft: Math.round(r(name).left), nameRight: Math.round(r(name).right),
    nameOff: Math.round(Math.abs((r(name).left + r(name).right) / 2 - innerWidth / 2)),
    nameTop: Math.round(r(name).top), toolsLeft: Math.round(r(tools).left), toolsTop: Math.round(r(tools).top),
    zoomOut: text(q("zoomOut")), zoomIn: text(q("zoomIn")),
    borders: ["download", "print", "zoomIn", "fit"].map((a) => getComputedStyle(q(a)).borderTopWidth),
    pageText: /page \\d+ ?\\/ ?\\d+/.test(bar.innerText),
  };
})()`;
await run(
  "resume page: leave on the left, the name in the middle, the tools on the right (1291×808)",
  DESKTOP,
  async (tab) => {
    await tab.go("resume/", 4000);
    const t = await tab.evaluate(TOOLBAR);
    check(
      "cd ~ is on the left, with its [esc] hint",
      t.leave === "[esc] cd ~" && t.leaveRight < t.nameLeft,
      t,
    );
    check(
      "the file name is in the middle of the screen",
      t.nameOff <= 2 && t.nameRight < t.toolsLeft,
      t,
    );
    check("the zoom buttons are just [-] and [+]", t.zoomOut === "[-]" && t.zoomIn === "[+]", t);
    check(
      "download and print are bordered buttons, the zoom controls plain text",
      t.borders[0] === "1px" &&
        t.borders[1] === "1px" &&
        t.borders[2] === "0px" &&
        t.borders[3] === "0px",
      t,
    );
    check("and there is no page 1/1", !t.pageText, t);
  },
);
await run(
  "resume page: on a phone the name is centred above the tools, with no [esc] hint (390×844, touch)",
  { width: 390, height: 844, mobile: true },
  async (tab) => {
    await tab.go("resume/", 4000);
    const t = await tab.evaluate(TOOLBAR);
    check(
      "the name is centred on the first row, the tools on the next",
      t.nameOff <= 2 && t.toolsTop > t.nameTop,
      t,
    );
    check(
      "cd ~ is there without a key hint, and the buttons are bordered",
      t.leave === "cd ~" && t.borders[0] === "1px" && t.borders[1] === "1px",
      t,
    );
  },
);

// On a phone each control's tap area reaches 8px past it (a ::before), so two rows of controls
// need 16px between them or a tap in one row's area lands on the other row's control.
await run(
  "resume page: the toolbar's wrapped rows keep their tap areas apart (320×568, touch)",
  { width: 320, height: 568, mobile: true },
  async (tab) => {
    await tab.go("resume/", 4000);
    const t = await tab.evaluate(`(() => {
      const els = [...document.querySelectorAll("header button, header a")];
      const rs = els.map((el) => el.getBoundingClientRect());
      const clash = [];
      for (let i = 0; i < rs.length; i++)
        for (let j = i + 1; j < rs.length; j++) {
          const a = rs[i], b = rs[j];
          const sameRow = a.top < b.bottom && b.top < a.bottom;
          const across = a.left - 6 < b.right + 6 && b.left - 6 < a.right + 6;
          const gap = Math.max(b.top - a.bottom, a.top - b.bottom);
          if (!sameRow && across && gap < 16)
            clash.push([els[i].innerText.trim().slice(0, 12), els[j].innerText.trim().slice(0, 12), Math.round(gap)]);
        }
      return { controls: els.length, clash };
    })()`);
    check("there are several controls", t.controls >= 5, t);
    check("no tap area reaches a control on another row", t.clash.length === 0, t);
  },
);

// Esc leaves. A tab the app opened (it has an opener) closes itself, which lands back on the app's
// tab; where the browser won't close it, or the visitor came straight here, it goes home in place.
await run(
  "resume page: Esc and cd ~ go home, or close a tab the app opened (1291×808)",
  DESKTOP,
  async (tab) => {
    const stub = (opener) =>
      tab.evaluate(`(() => { window.__closed = 0; window.close = () => { window.__closed++; };
      ${opener ? 'Object.defineProperty(window, "opener", { value: {}, configurable: true });' : ""} })()`);
    const home = (p) => p === "/Portfolio/" || p === "/Portfolio";
    await tab.go("resume/", 4000);
    await stub(false);
    await tab.key("Escape");
    await sleep(1200);
    const direct = await tab.evaluate(`({ path: location.pathname, closed: window.__closed })`);
    check(
      "straight here, Esc goes home without closing anything",
      home(direct.path) && direct.closed === 0,
      direct,
    );

    await tab.go("resume/", 4000);
    await stub(true);
    await tab.key("Escape");
    const soon = await tab.evaluate(`({ path: location.pathname, closed: window.__closed })`);
    check(
      "opened by the app, Esc closes the tab first",
      soon.closed === 1 && soon.path.endsWith("/resume/"),
      soon,
    );
    await sleep(900);
    check("and where that is refused it goes home", home(await tab.evaluate("location.pathname")));

    await tab.go("resume/", 4000);
    await stub(true);
    await tab.click(`document.querySelector('[data-action="leave"]')`);
    const clicked = await tab.evaluate(`({ closed: window.__closed, path: location.pathname })`);
    check(
      "clicking cd ~ does the same",
      clicked.closed === 1 && clicked.path.endsWith("/resume/"),
      clicked,
    );
  },
);

// The app's own tab for the resume keeps its opener, which is what lets that tab close itself;
// other sites' tabs never do.
await run(
  "the resume opens with its opener kept, other sites without (1291×808)",
  DESKTOP,
  async (tab) => {
    await tab.go("#home");
    await tab.evaluate(
      `window.__open = []; window.open = (...a) => { __open.push(a); return null; };`,
    );
    await tab.key("r");
    await tab.key("g");
    const opened = await tab.evaluate("window.__open");
    check(
      "r opens the resume page in a new tab with no noopener",
      opened[0] &&
        opened[0][0].endsWith("/Portfolio/resume/") &&
        opened[0][1] === "_blank" &&
        opened[0][2] == null,
      { opened },
    );
    check("g (GitHub) still opens with noopener", opened[1] && opened[1][2] === "noopener", {
      opened,
    });
  },
);

// A phone turned sideways (or a resized window, or a scrollbar appearing) changes the room the
// page has: while the zoom is the opening fit it follows the room, and once the visitor has
// zoomed by hand it stays where they put it.
await run(
  "resume page re-fits when the screen changes size, until zoomed by hand (390×844, touch)",
  { width: 390, height: 844, mobile: true },
  async (tab) => {
    const resize = (width, height) =>
      tab.send("Emulation.setDeviceMetricsOverride", {
        width,
        height,
        deviceScaleFactor: 1,
        mobile: true,
      });
    const ROOM = `(() => { const s = document.querySelector("main");
      return { page: ${RESUME.pageW}, room: s.clientWidth - 32, zoom: ${RESUME.zoom} }; })()`;
    await tab.go("resume/", 4000);
    const portrait = await tab.evaluate(ROOM);
    await resize(700, 390);
    await sleep(1200);
    const landscape = await tab.evaluate(ROOM);
    check(
      "turned to landscape, the page is re-fitted to the new width",
      Math.abs(landscape.page - landscape.room) <= 2 && landscape.page > portrait.page,
      { portrait, landscape },
    );
    await resize(390, 844);
    await sleep(1200);
    const back = await tab.evaluate(ROOM);
    check("and back again", Math.abs(back.page - back.room) <= 2, { back });
    await tab.tap(
      `[...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "zoom in")`,
    );
    await sleep(700);
    const byHand = await tab.evaluate(ROOM);
    await resize(700, 390);
    await sleep(1200);
    const after = await tab.evaluate(ROOM);
    check("after zooming by hand, a resize leaves the zoom alone", after.zoom === byHand.zoom, {
      byHand,
      after,
    });
  },
);

// Exact touches for the gesture checks (Input.dispatchTouchEvent takes the fingers' positions,
// so each check chooses where they start; synthesizePinchGesture can't).
const touchPoints = (xs, y) =>
  xs.map((x, i) => ({ x, y, id: i + 1, radiusX: 4, radiusY: 4, force: 1 }));
async function pinchOn(tab, { x = 195, y, from = 30, to = 60, steps = 12, stagger = 0 }) {
  if (stagger) {
    // The second finger lands a moment after the first, as a real pinch does.
    await tab.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: touchPoints([x - from], y),
    });
    await sleep(stagger);
  }
  await tab.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: touchPoints([x - from, x + from], y),
  });
  for (let i = 1; i <= steps; i++) {
    const half = from + ((to - from) * i) / steps;
    await tab.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: touchPoints([x - half, x + half], y),
    });
    await sleep(20);
  }
  await tab.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await sleep(600);
}
async function tapAt(tab, x, y) {
  await tab.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: touchPoints([x], y),
  });
  await sleep(40);
  await tab.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}
const PHONE_STATE = `(() => { const p = document.querySelector("[data-page]").getBoundingClientRect();
  return { vv: +visualViewport.scale.toFixed(3), label: ${RESUME.zoom}, pageW: Math.round(p.width),
    headerW: Math.round(document.querySelector("header").getBoundingClientRect().width),
    fx: +((195 - p.left) / p.width).toFixed(3), fy: +((200 - p.top) / p.height).toFixed(3) }; })()`;
const pct = (label) => parseInt(label, 10);

// Two fingers on the PDF zoom the PDF, not the whole browser page: the label follows, the
// toolbar stays the size it was, and the spot between the fingers stays between them.
await run(
  "resume page: a pinch on the page zooms the PDF, not the site (390×844, touch)",
  { width: 390, height: 844, mobile: true },
  async (tab) => {
    await tab.go("resume/", 4000);
    const before = await tab.evaluate(PHONE_STATE);
    await pinchOn(tab, { y: 200, from: 30, to: 60 }); // twice as far apart
    const after = await tab.evaluate(PHONE_STATE);
    check(
      "the browser's own page zoom stayed at 1 (the toolbar didn't grow)",
      after.vv === 1 && after.headerW === before.headerW,
      { before, after },
    );
    check("the label follows the pinch", pct(after.label) > pct(before.label) * 1.8, {
      before,
      after,
    });
    check("and the page grew with it", after.pageW > before.pageW * 1.8, { before, after });
    check(
      "the spot between the fingers is still between them",
      Math.abs(after.fx - before.fx) < 0.03 && Math.abs(after.fy - before.fy) < 0.03,
      { before, after },
    );
  },
);

// Fingers never land at the same instant: a pinch whose second finger comes 60ms after the first
// (before anything has moved) must work too. (A pinch can't start in the middle of a one-finger
// scroll: the browser has taken that finger and cancelled its pointer. Left on purpose.)
await run(
  "resume page: a pinch whose second finger lands a moment later still zooms the PDF (390×844, touch)",
  { width: 390, height: 844, mobile: true },
  async (tab) => {
    await tab.go("resume/", 4000);
    const before = await tab.evaluate(PHONE_STATE);
    await pinchOn(tab, { y: 300, from: 30, to: 60, stagger: 60 });
    const after = await tab.evaluate(PHONE_STATE);
    check(
      "the PDF zoomed and the browser's own zoom didn't",
      pct(after.label) > pct(before.label) * 1.8 && after.vv === 1,
      { before, after },
    );
  },
);

// The toolbar is outside the stage: a pinch with both fingers inside it is still the browser's.
await run(
  "resume page: a pinch inside the toolbar still zooms the whole page (390×844, touch)",
  { width: 390, height: 844, mobile: true },
  async (tab) => {
    await tab.go("resume/", 4000);
    const before = await tab.evaluate(PHONE_STATE);
    await pinchOn(tab, { y: 24, from: 30, to: 90 }); // the browser needs a wider span to start
    const after = await tab.evaluate(PHONE_STATE);
    check("the browser zoomed the page (a way to magnify the toolbar remains)", after.vv > 1, {
      before,
      after,
    });
    check("and the PDF's own zoom didn't move", after.label === before.label, { before, after });
  },
);

await run(
  "resume page: a double-tap flips between fit and 100% (390×844, touch)",
  { width: 390, height: 844, mobile: true },
  async (tab) => {
    await tab.go("resume/", 4000);
    const fit = await tab.evaluate(RESUME.zoom);
    await tapAt(tab, 195, 300);
    await sleep(80);
    await tapAt(tab, 195, 300);
    await sleep(700);
    check("from fit, a double-tap goes to 100%", (await tab.evaluate(RESUME.zoom)) === "100%", {
      fit,
      now: await tab.evaluate(RESUME.zoom),
    });
    await tapAt(tab, 195, 300);
    await sleep(80);
    await tapAt(tab, 195, 300);
    await sleep(700);
    check("and the next one back to fit", (await tab.evaluate(RESUME.zoom)) === fit, {
      fit,
      now: await tab.evaluate(RESUME.zoom),
    });
  },
);

// A laptop trackpad pinch arrives as Ctrl+wheel: over the page it zooms the PDF and the browser
// doesn't also zoom (default prevented); the wheel without Ctrl still just scrolls.
await run(
  "resume page: Ctrl+wheel over the page zooms the PDF (1291×808)",
  DESKTOP,
  async (tab) => {
    await tab.go("resume/", 4000);
    await tab.evaluate(
      `window.__wheel = []; document.addEventListener("wheel", (e) => __wheel.push(e.defaultPrevented));`,
    );
    const wheel = (deltaY, modifiers) =>
      tab.send("Input.dispatchMouseEvent", {
        type: "mouseWheel",
        x: 640,
        y: 400,
        deltaX: 0,
        deltaY,
        modifiers,
      });
    await wheel(-50, 2); // Ctrl
    await sleep(500);
    check("Ctrl+wheel up zooms in (e^0.25 = 128%)", (await tab.evaluate(RESUME.zoom)) === "128%", {
      zoom: await tab.evaluate(RESUME.zoom),
    });
    check("and the browser's own zoom is prevented", (await tab.evaluate("__wheel[0]")) === true);
    await wheel(-50, 0);
    await sleep(300);
    check(
      "without Ctrl the wheel is left alone",
      (await tab.evaluate(RESUME.zoom)) === "128%" && (await tab.evaluate("__wheel[1]")) === false,
    );
  },
);

// A wheel or pinch event that doesn't change the zoom must not end the opening fit: after it, a
// narrower window still re-fits the page (deltaY 0 asks for no zoom at all).
await run(
  "resume page: an event that changes nothing keeps the fit following (1291×808)",
  DESKTOP,
  async (tab) => {
    await tab.go("resume/", 4000);
    const before = await tab.evaluate(RESUME.zoom);
    await tab.send("Input.dispatchMouseEvent", {
      type: "mouseWheel",
      x: 640,
      y: 400,
      deltaX: 0,
      deltaY: 0,
      modifiers: 2,
    });
    await sleep(300);
    await tab.send("Emulation.setDeviceMetricsOverride", {
      width: 600,
      height: 808,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await sleep(1200);
    const after = await tab.evaluate(RESUME.zoom);
    check("the page still re-fits when the window narrows", before === "100%" && pct(after) < 80, {
      before,
      after,
    });
  },
);

// Wheel events can arrive several to a frame: each must build on the one before, not on the zoom
// the screen last showed. Three notches fired in one task: 1.284 × 1.284 × 1.284 = 2.117.
await run("resume page: wheel events within one frame add up (1291×808)", DESKTOP, async (tab) => {
  await tab.go("resume/", 4000);
  await tab.evaluate(`(() => { const stage = document.querySelector("main");
    for (let i = 0; i < 3; i++)
      stage.dispatchEvent(new WheelEvent("wheel", { ctrlKey: true, deltaY: -50, clientX: 640, clientY: 400, bubbles: true, cancelable: true })); })()`);
  await sleep(600);
  check("three notches in one task give 212%", (await tab.evaluate(RESUME.zoom)) === "212%", {
    zoom: await tab.evaluate(RESUME.zoom),
  });
});

// The phone toolbar's controls are text-sized but reach 44px rows (an invisible ::before).
await run(
  "resume page: toolbar taps reach 44px on a phone (390×844, touch)",
  { width: 390, height: 844, mobile: true },
  async (tab) => {
    await tab.go("resume/", 4000);
    const misses =
      await tab.evaluate(`[...document.querySelectorAll("header button, header a")].flatMap((el) => {
      const r = el.getBoundingClientRect(), cx = r.left + r.width / 2;
      return [r.top - 6, r.bottom + 6]
        .filter((y) => document.elementFromPoint(cx, y)?.closest("button, a") !== el)
        .map((y) => el.textContent.trim() + " @" + Math.round(y));
    })`);
    const sizes = await tab.evaluate(
      `[...document.querySelectorAll("header button, header a")].map((el) => Math.round(el.getBoundingClientRect().height))`,
    );
    check("a tap 6px above or below each control still hits it", misses.length === 0, { misses });
    check(
      "while the controls themselves stay text-sized",
      sizes.every((h) => h <= 36),
      { sizes },
    );
  },
);

// A key or a touch flashes the control it activates (src/lib/pressFx.js), a mouse click doesn't.
await run(
  "resume page: a key and a touch flash their button (390×844, touch)",
  { width: 390, height: 844, mobile: true },
  async (tab) => {
    await tab.go("resume/", 4000);
    const flashed = (action) =>
      tab.evaluate(
        `document.querySelector('[data-action="${action}"]')?.hasAttribute("data-pressed")`,
      );
    await tab.keyDown("+");
    await sleep(40);
    check("the + key flashes the zoom-in button", await flashed("zoomIn"));
    await tab.keyUp("+");
    await sleep(400);
    await tab.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: touchPoints(
        [
          await tab.evaluate(
            `Math.round(document.querySelector('[data-action="fit"]').getBoundingClientRect().left + 10)`,
          ),
        ],
        await tab.evaluate(
          `Math.round(document.querySelector('[data-action="fit"]').getBoundingClientRect().top + 8)`,
        ),
      ),
    });
    await sleep(40);
    check("a touch flashes the fit button", await flashed("fit"));
    await tab.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  },
);

// Print sends the file itself: through a hidden frame where the browser prints PDFs reliably, by
// opening it where it doesn't (touch, Safari). A print dialog can't be driven, so check the route.
await run(
  "resume page: print uses the PDF file, in a frame on a desktop (1291×808)",
  DESKTOP,
  async (tab) => {
    await tab.go("resume/", 4000);
    await tab.evaluate(`Object.defineProperty(navigator, "pdfViewerEnabled", { get: () => true }); window.__opened = [];
    window.open = (u) => __opened.push(u);`);
    await tab.click(`document.querySelector('[data-action="print"]')`);
    await sleep(600);
    const st = await tab.evaluate(
      `({ frames: [...document.querySelectorAll("iframe")].map((f) => new URL(f.src).pathname), opened: window.__opened })`,
    );
    check(
      "a hidden frame loads the PDF file",
      st.frames.length === 1 && st.frames[0].endsWith("/Danny_s_Resume.pdf"),
      st,
    );
  },
);
await run(
  "resume page: print opens the PDF file on a phone (390×844, touch)",
  { width: 390, height: 844, mobile: true },
  async (tab) => {
    await tab.go("resume/", 4000);
    await tab.evaluate(`window.__opened = []; window.open = (u) => __opened.push(u);`);
    await tab.tap(`document.querySelector('[data-action="print"]')`);
    await sleep(400);
    const st = await tab.evaluate(
      `({ frames: document.querySelectorAll("iframe").length, opened: window.__opened })`,
    );
    check(
      "the file opens for the browser's own viewer, with no frame",
      st.frames === 0 && st.opened.length === 1 && st.opened[0].endsWith("/Danny_s_Resume.pdf"),
      st,
    );
  },
);

// Leaving while the page is still being drawn must not log an error (a render the destroyed
// document rejects is not a failure).
await run("resume page can be left mid-render (1291×808)", DESKTOP, async (tab) => {
  await tab.go("resume/", 250);
  await tab.click(
    `[...document.querySelectorAll("a")].find((a) => a.textContent.includes("cd ~"))`,
  );
  await sleep(2500);
  const here = await tab.evaluate("location.pathname");
  check("cd ~ went home", here === "/Portfolio/" || here === "/Portfolio", { here });
});

await run("desktop shows key labels (1291×808)", DESKTOP, async (tab) => {
  await tab.go("#home");
  check("key labels are on screen", (await tab.evaluate(LABELS_SHOWN)) > 10, {
    shown: await tab.evaluate(LABELS_SHOWN),
  });
  check(
    "the egg's start box says click or enter",
    (await tab.evaluate(START_TEXT)) === "click or [↲] to start",
    { text: await tab.evaluate(START_TEXT) },
  );
  await tab.click(`document.querySelector("[data-egg]")`);
  await sleep(500);
  const rule = await tab.evaluate(
    `[...document.querySelectorAll('[role="dialog"][aria-label="how to play"] div')].map((d) => d.innerText).find((t) => t.includes("pull them out"))`,
  );
  check(
    "the rules card names the keys",
    /exactly \d.*: click, \[↲\] or \[space\]$/.test(rule ?? ""),
    {
      rule,
    },
  );
});

// How much of the screen the intro's reveal still covers (0 once it's done).
const COVERED = `(()=>{const c=document.querySelector('[data-reveal-cover]');const a=c&&c.getAnimations().find(x=>x.playState==='running');
  if(!a)return c?innerHeight:0;const n=+(String(a.effect.getTiming().easing).match(/steps\\((\\d+)/)||[0,1])[1];
  return Math.round(innerHeight*(1-Math.floor(a.effect.getComputedTiming().progress*n)/n))})()`;
const waitForCover = async (tab) => {
  for (let i = 0; i < 300; i++) {
    if (await tab.evaluate("!!document.querySelector('[data-reveal-cover]')")) return true;
    await sleep(20);
  }
  return false;
};

await run("intro (1291×808)", DESKTOP, async (tab) => {
  await tab.go("", 0);
  const appeared = await waitForCover(tab);
  const covered = await tab.evaluate(COVERED);
  await sleep(800);
  check(
    "the reveal uncovers the screen, then goes",
    appeared && covered > 0 && (await tab.evaluate(COVERED)) === 0,
    { appeared, covered },
  );
  await sleep(1500);
  check(
    "the heading types in after it",
    (await tab.evaluate(H1_TEXT)) === (await tab.evaluate(H1_FULL)),
  );
});

// Tab belongs to the intro too: it must not move focus to the page underneath, where it
// would sit unseen behind the cover.
await run("Tab during the intro focuses nothing underneath (1291×808)", DESKTOP, async (tab) => {
  await tab.go("", 700);
  const playing = await tab.evaluate("!!document.documentElement.dataset.loading");
  await tab.key("Tab");
  await tab.key("Tab", 8);
  const at = await tab.evaluate(
    `document.activeElement === document.body ? "body" : document.activeElement.tagName`,
  );
  check("the intro is playing and focus is still on the body", playing && at === "body", {
    playing,
    at,
  });
});

await run("intro skipped with Enter (1291×808)", DESKTOP, async (tab) => {
  await tab.go("", 900);
  const playing = await tab.evaluate("!!document.documentElement.dataset.loading");
  await tab.key("Enter");
  await sleep(1600);
  check(
    "Enter skips it and the heading types in",
    playing && (await tab.evaluate(H1_TEXT)) === (await tab.evaluate(H1_FULL)),
    { playing },
  );
});

// A fast scroll as the reveal starts, and again mid-sweep (it uncovers the screen in ~0.3s).
for (const after of [0, 150])
  await run(`scrolling ${after}ms into the intro's reveal (1291×808)`, DESKTOP, async (tab) => {
    await tab.go("", 0);
    await waitForCover(tab);
    await sleep(after);
    await tab.send("Input.synthesizeScrollGesture", {
      x: 640,
      y: 500,
      yDistance: -1200,
      speed: 3000,
      gestureSourceType: "touch",
      preventFling: true,
    });
    const covered = await tab.evaluate(COVERED);
    check("a fast scroll never runs into unrevealed page", covered === 0, {
      covered,
      y: await tab.evaluate("Math.round(scrollY)"),
    });
  });

await run("smoke (1291×808)", DESKTOP, async (tab) => {
  await tab.go("#projects");
  await tab.gesture(120);
  await sleep(600);
  const y0 = await tab.evaluate("Math.round(scrollY)");
  await tab.click(`document.querySelector('[data-row="1"]')`, 30);
  await sleep(1200);
  const opened =
    (await tab.evaluate("location.pathname")).includes("/projects/") &&
    (await tab.evaluate("!!document.querySelector('[data-detail-title]')"));
  await tab.key("Escape");
  await sleep(1500);
  const y1 = await tab.evaluate("Math.round(scrollY)");
  check(
    "a project opens, and Esc comes back to the same list position",
    opened && Math.abs(y1 - y0) <= 2,
    { opened, y0, y1 },
  );
  const theme = await tab.evaluate("document.documentElement.dataset.theme");
  await tab.key("t");
  check(
    "t switches the theme",
    (await tab.evaluate("document.documentElement.dataset.theme")) !== theme,
  );
  await tab.key("t");
  await tab.key("?");
  await sleep(300);
  const popup = await tab.evaluate("!!document.querySelector('[role=dialog]')");
  await tab.key("Escape");
  await sleep(300);
  check(
    "? opens the keys popup and Esc closes it",
    popup && !(await tab.evaluate("!!document.querySelector('[role=dialog]')")),
  );
  await tab.key("`");
  await sleep(400);
  await tab.send("Input.insertText", { text: "./app --mode terminal" });
  await tab.key("Enter");
  await sleep(1200);
  const mode = () => tab.evaluate("document.querySelector('[data-mode]')?.dataset.mode");
  const term = await mode();
  await tab.send("Input.insertText", { text: "exit" });
  await tab.key("Enter");
  await sleep(1200);
  check("terminal mode opens and exit comes back", term === "term" && (await mode()) === "gui", {
    term,
  });
  await tab.go("projects/recall/");
  check(
    "a project deep link shows the project",
    await tab.evaluate("!!document.querySelector('[data-detail-title]')"),
  );
  await tab.go("nope/", 1500);
  check(
    "an unknown path shows the 404",
    /nope/.test(await tab.evaluate("document.body.innerText")),
  );
  await tab.go("#home", 3000);
  const egg = await tab.click(
    `[...document.querySelectorAll('button')].find(b=>/to start/.test(b.textContent))`,
  );
  await sleep(800);
  check(
    "the egg's start box starts a round",
    egg &&
      !(await tab.evaluate(
        `[...document.querySelectorAll('button')].some(b=>/to start/.test(b.textContent))`,
      )),
  );
});

// Reduced motion reduces, it doesn't remove: text still types in, carets blink, the egg
// plays and presses flash; what moves across the screen calms (no reveal sweep, instant
// jumps).
const REDUCED = { ...DESKTOP, reducedMotion: true };

await run("reduced motion: the intro (1291×808)", REDUCED, async (tab) => {
  await tab.go("", 900);
  const booting = await tab.evaluate("!!document.documentElement.dataset.loading");
  let cover = false;
  for (let i = 0; i < 200 && !cover; i++) {
    cover = await tab.evaluate("!!document.querySelector('[data-reveal-cover]')");
    if (await tab.evaluate("!document.documentElement.dataset.loading")) break;
    await sleep(25);
  }
  // Typing, not just shown: some sample catches the heading part-way.
  const full = await tab.evaluate(H1_FULL),
    seen = new Set();
  for (let i = 0; i < 120; i++) {
    seen.add(await tab.evaluate(H1_TEXT));
    await sleep(25);
  }
  const partway = [...seen].some((s) => s && s !== full);
  check("the boot log still plays", booting);
  check("but the page is uncovered at once (no reveal sweep)", !cover);
  check("and the heading types in after it", partway && seen.has(full), [...seen].slice(0, 4));
});

await run("reduced motion: the page (1291×808)", REDUCED, async (tab) => {
  await tab.go("#home");
  const egg = () => tab.evaluate(`document.querySelector('[data-sec="0"] pre')?.textContent ?? ""`);
  const e0 = await egg();
  await sleep(600);
  check("the egg keeps moving", e0 !== "" && (await egg()) !== e0);
  const caret = await tab.evaluate(
    `getComputedStyle(document.querySelector('h1'), '::after').animationName`,
  );
  check("the selected header's caret blinks", caret && caret !== "none", { caret });
  await tab.keyDown("t");
  const flashed = await tab.evaluate(`!!document.querySelector('[data-pressed]')`);
  await tab.keyUp("t");
  check("a key press flashes its button", flashed);
  const band = await tab.band();
  const before = await tab.typeIn(1);
  await tab.showTop(1, band.off + 60);
  check(
    "a section types in on scroll",
    before === "pending" && (await tab.typeIn(1)) === "started",
    {
      before,
    },
  );
  // Time from the key to skills parked, measured in the page.
  await tab.evaluate(`(()=>{window.__jumpMs=null;addEventListener('keydown',()=>{const s=performance.now(),
    f=document.querySelector('[data-sec="3"]');(function step(){
    if(Math.abs(f.getBoundingClientRect().top-${band.parked})<=2)__jumpMs=Math.round(performance.now()-s);
    else if(performance.now()-s<1500)requestAnimationFrame(step)})()},{once:true,capture:true})})()`);
  await tab.key("3");
  await sleep(600);
  const ms = await tab.evaluate("window.__jumpMs");
  check("a jump is instant (parked within 50ms of the key)", ms !== null && ms <= 50, { ms });
});

// The 404's egg (WCAG 2.2.2): it rolls for at most 5s, comes to rest on its side, and a
// click, the button or `r` rolls it again for another 5s at most.
// Long enough for the egg to have come to rest: it rolls for at most 5s (src/lib/egg/roll.js).
const EGG_REST_MS = 5200;
const EGG_404 = `document.querySelector('pre[role="img"]').textContent`;
const AGAIN_404 = `[...document.querySelectorAll('button')].find(b=>/roll again/.test(b.textContent))`;
// Still: three samples 150ms apart all read the same (a rolling egg changes every frame).
const eggStill = async (tab) => {
  const seen = new Set();
  for (let i = 0; i < 3; i++) {
    seen.add(await tab.evaluate(EGG_404));
    await sleep(150);
  }
  return seen.size === 1;
};

await run(
  "the 404 egg rests after 5s and rolls again on a click, a key or the button",
  DESKTOP,
  async (tab) => {
    await tab.go("nope/", 800);
    // Premise: it really is rolling at the start, and the replay button is not offered yet.
    const rolling = !(await eggStill(tab));
    const hiddenAtStart = await tab.evaluate(
      `getComputedStyle(${AGAIN_404}).visibility === "hidden"`,
    );
    check(
      "the 404 egg is rolling and the replay button hidden at the start",
      rolling && hiddenAtStart,
      {
        rolling,
        hiddenAtStart,
      },
    );
    await sleep(EGG_REST_MS);
    const stopped = await eggStill(tab);
    const shown = await tab.evaluate(`getComputedStyle(${AGAIN_404}).visibility === "visible"`);
    check("the 404 egg is at rest by about 6s, and the replay button shows", stopped && shown, {
      stopped,
      shown,
    });

    // A click on the egg rolls it again, and it rests again within 5s.
    await tab.click(`document.querySelector('pre[role="img"]')`);
    await sleep(300);
    const clickRolls = !(await eggStill(tab));
    const hintHidden = await tab.evaluate(`getComputedStyle(${AGAIN_404}).visibility === "hidden"`);
    await sleep(EGG_REST_MS);
    const clickRests = await eggStill(tab);
    check(
      "a click on the 404 egg rolls it again (the replay button hides while it rolls), and it rests again",
      clickRolls && hintHidden && clickRests,
      { clickRolls, hintHidden, clickRests },
    );

    // `r` does the same, but not with single-character shortcuts off.
    await tab.evaluate(`document.documentElement.dataset.keys = "off"`);
    await tab.key("r");
    await sleep(300);
    const offIgnored = await eggStill(tab);
    await tab.evaluate(`document.documentElement.dataset.keys = "on"`);
    await tab.key("r");
    await sleep(300);
    const keyRolls = !(await eggStill(tab));
    await sleep(EGG_REST_MS);
    const keyRests = await eggStill(tab);
    check(
      "r rolls the 404 egg again (not with shortcuts off), and it rests again",
      offIgnored && keyRolls && keyRests,
      {
        offIgnored,
        keyRolls,
        keyRests,
      },
    );

    // The button (reachable by keyboard and screen reader) does it too.
    await tab.click(AGAIN_404);
    await sleep(300);
    const buttonRolls = !(await eggStill(tab));
    check("the replay button rolls the 404 egg again", buttonRolls, { buttonRolls });
    // The preference flipping while the egg rests: the button goes away with it (it would
    // do nothing), and turning it off again starts a rolling egg without a button.
    await sleep(EGG_REST_MS);
    const restedBeforeFlip = await eggStill(tab);
    const media = (value) =>
      tab.send("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-reduced-motion", value }],
      });
    await media("reduce");
    await sleep(500);
    const hiddenWhenReduced = await tab.evaluate(
      `getComputedStyle(${AGAIN_404}).visibility === "hidden"`,
    );
    await media("no-preference");
    await sleep(500);
    const rollingAgain = !(await eggStill(tab));
    const hiddenWhileRolling = await tab.evaluate(
      `getComputedStyle(${AGAIN_404}).visibility === "hidden"`,
    );
    check(
      "the 404 replay button follows the reduced-motion preference",
      restedBeforeFlip && hiddenWhenReduced && rollingAgain && hiddenWhileRolling,
      { restedBeforeFlip, hiddenWhenReduced, rollingAgain, hiddenWhileRolling },
    );
  },
);

await run(
  "reduced motion: the 404 egg holds one still frame and offers no replay",
  REDUCED,
  async (tab) => {
    await tab.go("nope/", 800);
    await sleep(1200);
    const still = await eggStill(tab);
    const hidden = await tab.evaluate(`getComputedStyle(${AGAIN_404}).visibility === "hidden"`);
    check("the 404 egg is still from the start, with no replay button", still && hidden, {
      still,
      hidden,
    });
    await tab.key("r");
    await sleep(400);
    check("r does not start the egg under reduced motion", await eggStill(tab));
  },
);

/* ---------- the native cursor ---------- */

// The custom cursor (components/overlay/Cursor.jsx) hides the system one with a single rule,
// `html.cursor-custom * { cursor: none !important }` (globals.css), and adds that class once it
// mounts on a mouse or trackpad. Where that rule is lost, a visitor sees the system cursor on top
// of the custom one. So after a real mouse move, over each kind of thing a pointer can land on,
// the element under it must compute `cursor: none`, the class must be on <html>, and the custom
// cursor must be showing in the state that spot calls for (a spot with no `state` only checks the
// cursor is shown). A `required` spot must exist, so a rename can't quietly shrink the coverage;
// the gui's text field is optional (its input isn't on the page until the shell opens).
const GUI_SPOTS = [
  { name: "the hero heading", sel: "h1", state: "arrow", required: true },
  { name: "a button", sel: "button", state: "pointer", required: true },
  { name: "a link", sel: "a[href]", state: "pointer", required: true },
  { name: "a project row", sel: "[data-row]", required: true },
  { name: "a tooltip target", sel: "[data-tip]", required: true },
  { name: "a skill row", sel: "#skills [data-skillrow]", required: true },
  { name: "the egg", sel: 'pre[role="img"]', state: "pan", required: true },
  { name: "a text field", sel: "input", state: "text" },
];
// The terminal's prompt input sits under a click-to-focus pane, so the element under the pointer
// there is the pane (an arrow), not the input: no state is asserted for it.
const TERM_SPOTS = [
  { name: "the prompt", sel: '[data-mode="term"] input', required: true },
  { name: "the terminal output", sel: '[data-mode="term"] pre', required: true },
  { name: "the terminal pane", sel: '[data-mode="term"]', state: "arrow", required: true },
  { name: "a button", sel: '[data-mode="term"] button', state: "pointer", required: true },
];

// Moves a real mouse onto the first visible element matching `sel`, then reads what a visitor
// would be shown: the class, the computed cursor of the element under the pointer, and the
// custom cursor's own state. `null` when nothing matches.
async function nativeCursorAt(tab, sel) {
  const at = await tab.evaluate(`(() => {
    const e = [...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
    if (!e) return null;
    e.scrollIntoView({ block: "center" });
    const r = e.getBoundingClientRect();
    return { x: Math.round(r.x + Math.min(r.width / 2, 40)), y: Math.round(r.y + r.height / 2) };
  })()`);
  if (!at) return null;
  await tab.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 });
  await tab.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...at });
  await sleep(250);
  return tab.evaluate(`(() => {
    const under = document.elementFromPoint(${at.x}, ${at.y});
    const cur = document.querySelector("[data-set]");
    return {
      class: document.documentElement.classList.contains("cursor-custom"),
      native: under ? getComputedStyle(under).cursor : "no element",
      under: under ? under.tagName.toLowerCase() : null,
      state: cur?.dataset.state,
      hidden: cur?.dataset.hidden,
    };
  })()`);
}

// Waits out the intro: its overlay (a full-screen <pre>) covers the page while it plays, so a
// pointer moved then lands on the overlay, not the spot. Under load it outlasts a fixed wait
// (the terminal case's button read as an arrow 2.5s after a reload, 2026-12-06).
const introGone = (tab) =>
  tab.evaluate(`(async () => { for (let t = 0; t < 12000; t += 100) {
    const h = document.documentElement;
    if (!h.classList.contains("boot-intro") && !h.dataset.loading) return true;
    await new Promise((r) => setTimeout(r, 100)); } return false; })()`);

async function checkNativeCursor(tab, spots, where) {
  check(`${where}: the intro is over before the pointer moves`, await introGone(tab));
  const bad = [],
    missing = [];
  for (const s of spots) {
    const r = await nativeCursorAt(tab, s.sel);
    if (!r) {
      if (s.required) missing.push(s.name);
      continue;
    }
    if (!r.class || r.native !== "none" || r.hidden !== "false" || (s.state && r.state !== s.state))
      bad.push({ spot: s.name, wanted: s.state, ...r });
  }
  check(`${where}: every required spot is on the page`, !missing.length, { missing });
  check(
    `${where}: the native cursor is hidden and the custom one shows at every spot`,
    !bad.length,
    bad,
  );
}

await run(
  "the native cursor is hidden under the custom one (gui, 1291×808)",
  DESKTOP,
  async (tab) => {
    await tab.go("#home");
    await sleep(1500);
    await checkNativeCursor(tab, GUI_SPOTS, "gui");
  },
);

await run(
  "the native cursor is hidden under the custom one (terminal, 1291×808)",
  DESKTOP,
  async (tab) => {
    await openTerm(tab);
    await checkNativeCursor(tab, TERM_SPOTS, "terminal");
  },
);

// The cursor decides whether to hide the system one from the primary pointer, and that can change
// after the page loads (DevTools' device toolbar, a tablet or touch screen attached): touch events
// then arrive that the custom cursor ignores, so it must stop hiding the system cursor, and take
// over again when a mouse is the primary pointer again.
await run("the cursor follows the pointer capability (gui, 1291×808)", DESKTOP, async (tab) => {
  await tab.go("#home");
  await sleep(1500);
  const read = () =>
    tab.evaluate(`(() => ({
      class: document.documentElement.classList.contains("cursor-custom"),
      native: getComputedStyle(document.body).cursor,
      hidden: document.querySelector("[data-set]")?.dataset.hidden,
      fine: matchMedia("(hover: hover) and (pointer: fine)").matches,
    }))()`);
  const moveMouse = async () => {
    await tab.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 400, y: 300 });
    await tab.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 430, y: 330 });
    await sleep(300);
  };
  const touch = (on) =>
    Promise.all([
      tab.send("Emulation.setTouchEmulationEnabled", { enabled: on, maxTouchPoints: 1 }),
      tab.send("Emulation.setEmitTouchEventsForMouse", { enabled: on, configuration: "mobile" }),
    ]);

  await moveMouse();
  const mouse = await read();
  check(
    "with a mouse the system cursor is hidden and the custom one shows",
    mouse.class && mouse.native === "none" && mouse.hidden === "false",
    mouse,
  );
  await touch(true);
  await sleep(500);
  const touched = await read();
  check(
    "when touch becomes the primary pointer the system cursor is back and the custom one hides",
    !touched.fine && !touched.class && touched.native !== "none" && touched.hidden === "true",
    touched,
  );
  await touch(false);
  await sleep(500);
  await moveMouse();
  const again = await read();
  check(
    "when a mouse is primary again the custom cursor takes over",
    again.fine && again.class && again.native === "none" && again.hidden === "false",
    again,
  );
});

/* ---------- hardening batch ---------- */

// The head a page carries right now, and the head of the built file at its address (what a
// crawler gets there): moving around inside the app must leave the two equal.
const HEAD_LIVE = `(d => ({
  pathname: location.pathname,
  title: d.title,
  canonical: d.querySelector('link[rel="canonical"]')?.href,
  description: d.querySelector('meta[name="description"]')?.content,
  ogTitle: d.querySelector('meta[property="og:title"]')?.content,
  ogDescription: d.querySelector('meta[property="og:description"]')?.content,
  ogUrl: d.querySelector('meta[property="og:url"]')?.content,
  twTitle: d.querySelector('meta[name="twitter:title"]')?.content,
  twDescription: d.querySelector('meta[name="twitter:description"]')?.content,
}))(document)`;
const HEAD_BUILT = `fetch(location.pathname).then(r => r.text()).then(t => {
  const d = new DOMParser().parseFromString(t, "text/html");
  return ${HEAD_LIVE.replace("location.pathname,", "location.pathname,").replace("(document)", "(d)")};
})`;
const headMatches = async (tab) => {
  const live = await tab.evaluate(HEAD_LIVE),
    built = await tab.evaluate(HEAD_BUILT);
  return { same: JSON.stringify(live) === JSON.stringify(built), live, built };
};

await run("the head follows the route (1291×808)", DESKTOP, async (tab) => {
  await tab.go("#projects");
  await tab.gesture(120);
  await sleep(600);
  const home = await headMatches(tab);
  check("home: the head is the built home page's", home.same, home);
  await tab.click(`document.querySelector('[data-row="1"]')`, 30);
  await sleep(1200);
  const opened = await headMatches(tab);
  check(
    "opened from the list: pathname, title, canonical, description, og and twitter match the page",
    opened.same &&
      /\/projects\//.test(opened.live.pathname) &&
      opened.live.canonical !== home.live.canonical,
    opened,
  );
  await tab.key("ArrowRight");
  await sleep(1200);
  const stepped = await headMatches(tab);
  check(
    "stepped to the next project: the head moved with it",
    stepped.same && stepped.live.pathname !== opened.live.pathname,
    stepped,
  );
  await tab.key("Escape");
  await sleep(1500);
  const back = await headMatches(tab);
  check(
    "back on the list: the head is home's again",
    back.same && back.live.canonical === home.live.canonical && back.live.title === home.live.title,
    back,
  );
});

// The skill panel never runs under the bars: capped to the room between them, scrolled inside,
// the focused option brought into view, and refitted when the window resizes. Git's list is the
// longest (it counts every item).
const PANEL_FIT = `(() => { const p = ${PANEL}; if (!p) return null;
  const r = p.getBoundingClientRect(), cs = getComputedStyle(document.documentElement),
    nav = parseFloat(cs.getPropertyValue("--nav-h")) || 58, bar = parseFloat(cs.getPropertyValue("--bar-h")) || 44;
  const a = document.activeElement, ar = a && a.closest("[data-skill-panel]") ? a.getBoundingClientRect() : null;
  return { top: Math.round(r.top), bottom: Math.round(r.bottom), nav, barTop: innerHeight - bar,
    clipped: p.scrollHeight > p.clientHeight, scrolled: Math.round(p.scrollTop),
    inside: r.top >= nav - 1 && r.bottom <= innerHeight - bar + 1,
    focusInView: ar ? ar.top >= r.top - 1 && ar.bottom <= r.bottom + 1 : null, buttons: p.querySelectorAll("button").length };
})()`;
for (const [label, view] of [
  ["800×450", { width: 800, height: 450 }],
  ["1291×808", DESKTOP],
]) {
  await run(`skills panel stays between the bars, Git (${label})`, view, async (tab) => {
    await tab.go("#skills");
    await tab.key("Tab"); // keyboard modality, so a script focus counts as :focus-visible
    await tab.evaluate(
      `${SKILL("Git")}.scrollIntoView({ block: "center" }); ${SKILL("Git")}.focus()`,
    );
    await sleep(800);
    const open = await tab.evaluate(PANEL_FIT);
    check(
      "Git's panel is open and between the bars",
      open && open.inside && open.buttons > 8,
      open,
    );
    if (view.height < 600)
      check("it is taller than its room, so it scrolls inside", open && open.clipped, open);
    await tab.key("Tab");
    for (let i = 0; i < 12; i++) await tab.key("Tab");
    const deep = await tab.evaluate(PANEL_FIT);
    check(
      "tabbing down the panel keeps the focused option in view, inside the bars",
      deep && deep.inside && deep.focusInView === true,
      deep,
    );
    // j walks the panel's buttons too (App's stepPanel focuses without scrolling the page).
    await tab.evaluate(`${PANEL}.scrollTop = 0; ${PANEL}.querySelector("button").focus()`);
    for (let i = 0; i < 11; i++) await tab.key("j");
    const walked = await tab.evaluate(PANEL_FIT);
    check(
      "j down the panel keeps the focused option in view",
      walked && walked.inside && walked.focusInView === true,
      walked,
    );
    if (view.height < 600) {
      // The window shrinks: the panel refits instead of keeping its old size.
      await tab.send("Emulation.setDeviceMetricsOverride", {
        width: 800,
        height: 380,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await sleep(700);
      const small = await tab.evaluate(PANEL_FIT);
      check("after the window shrinks it is still between the bars", small && small.inside, small);
    }
  });
}

// WCAG 2.5.8 (24px): the phone nav's ~/danny, which has the least reach, is hit over a 24px+
// column at its centre (counted by elementFromPoint down the column, so a neighbour's tap area
// overlapping it counts against it). The wider the row wraps, the less it gets.
for (const w of [390, 360, 320]) {
  await run(
    `~/danny reaches 24px+ on a phone (${w}×568, touch)`,
    { width: w, height: 568, mobile: true },
    async (tab) => {
      await tab.go("#home");
      await tab.hash("#projects");
      await tab.go("#projects");
      const hit = await tab.evaluate(`(() => {
        const el = [...document.querySelectorAll("nav a, nav button")].find((b) => b.textContent.includes("~/danny"));
        if (!el) return null;
        const r = el.getBoundingClientRect(), cx = Math.round(r.left + r.width / 2);
        let n = 0;
        for (let y = Math.round(r.top) - 40; y < r.bottom + 40; y++)
          if (document.elementFromPoint(cx, y)?.closest("a, button") === el) n++;
        return { n, height: Math.round(r.height), rows: new Set([...document.querySelectorAll("nav a, nav button")].map((b) => Math.round(b.getBoundingClientRect().top))).size };
      })()`);
      check(`its tap column is at least 24px tall`, hit && hit.n >= 24, hit);
    },
  );
}

// The resume and the 404 have no theme toggle: they follow the OS while no choice is saved, and
// another tab saving one (a `storage` event). Home keeps doing both.
const THEME = `document.documentElement.dataset.theme`;
const osScheme = (tab, value) =>
  tab.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-color-scheme", value }],
  });
for (const [name, path] of [
  ["resume page", "resume/"],
  ["404 page", "no-such-page/"],
]) {
  await run(`the ${name} follows the OS and other tabs' theme (1291×808)`, DESKTOP, async (tab) => {
    await osScheme(tab, "dark");
    await tab.go(path, 3500);
    const start = await tab.evaluate(THEME);
    // Another tab saves light: this one gets a storage event, not the write.
    await tab.evaluate(`localStorage.setItem("danny-theme", "light");
      dispatchEvent(new StorageEvent("storage", { key: "danny-theme", newValue: "light" }))`);
    await sleep(300);
    check(
      "a theme saved in another tab applies",
      start === "dark" && (await tab.evaluate(THEME)) === "light",
      { start, theme: await tab.evaluate(THEME) },
    );
    await osScheme(tab, "light");
    await osScheme(tab, "dark");
    await sleep(300);
    check("a saved choice beats an OS change", (await tab.evaluate(THEME)) === "light", {
      theme: await tab.evaluate(THEME),
    });
    // Cleared there: back to following the OS (dark now).
    await tab.evaluate(
      `localStorage.clear(); dispatchEvent(new StorageEvent("storage", { key: null }))`,
    );
    await sleep(300);
    check("a cleared choice follows the OS again", (await tab.evaluate(THEME)) === "dark", {
      theme: await tab.evaluate(THEME),
    });
    await osScheme(tab, "light");
    await sleep(400);
    check("and an OS change then applies", (await tab.evaluate(THEME)) === "light", {
      theme: await tab.evaluate(THEME),
    });
  });
}

// vim's `y` in terminal mode says what the system clipboard did: copied, or unavailable (the
// browser has none, or refuses). The yank itself (register, put) doesn't depend on it.
for (const [label, setup, want] of [
  [
    "no clipboard",
    `Object.defineProperty(navigator, "clipboard", { value: undefined })`,
    /clipboard unavailable/,
  ],
  [
    "a clipboard that refuses",
    `Object.defineProperty(navigator, "clipboard", { value: { writeText: () => Promise.reject(new Error("no")) } })`,
    /clipboard unavailable/,
  ],
  [
    "a clipboard that accepts",
    `Object.defineProperty(navigator, "clipboard", { value: { writeText: () => Promise.resolve() } })`,
    /copied to clipboard/,
  ],
]) {
  await run(`vim yank reports the clipboard: ${label} (1291×808)`, DESKTOP, async (tab) => {
    await tab.go("#home");
    await tab.key("`");
    await sleep(400);
    await tab.send("Input.insertText", { text: "./app --mode terminal" });
    await tab.key("Enter");
    await sleep(1200);
    await tab.send("Input.insertText", { text: "vim about.txt" });
    await tab.key("Enter");
    await sleep(800);
    await tab.evaluate(setup);
    const open = await tab.evaluate(`!!document.querySelector("[data-vl]")`);
    await tab.key("y");
    await tab.key("y");
    await sleep(400);
    const text = await tab.evaluate(`document.body.innerText`);
    check("vim is open and the status line reports the yank", open && want.test(text), {
      open,
      tail: text.slice(-200),
    });
  });
}

// A render error is contained: the embedded shell has its own boundary (the page stays up and the
// panel says so, with a close button), and one nothing closer catches lands on the route's
// error page, which has the way home, the resume and the contact link. The failures are made by
// poisoning an array method the render uses, since the app has no crash switch. The errors React
// reports for them are expected, so they are cleared before "no console errors".
// Where focus is: "alert" inside a boundary's notice, else the focused element's tag and its
// data-*/aria-label hints (so a lost focus reads "BODY").
const FOCUS_AT = `(() => { const a = document.activeElement;
  if (!a || a === document.body) return "BODY";
  if (a.closest('[role="alert"]')) return "alert";
  return a.tagName + (a.getAttribute("aria-label") ? ":" + a.getAttribute("aria-label") : ""); })()`;

await run("a shell render error stays in the shell (1291×808)", DESKTOP, async (tab) => {
  await tab.go("#home");
  await tab.key("`");
  await sleep(500);
  await tab.evaluate(`(() => { const j = Array.prototype.join;
    Array.prototype.join = function (...a) { if (this[0] === "projects" && this.length === 1) throw new Error("boom"); return j.apply(this, a); }; })()`);
  // The working directory changes, so the panel's heading renders its path and throws.
  await tab.send("Input.insertText", { text: "cd projects" });
  await tab.key("Enter");
  await sleep(500);
  const state = await tab.evaluate(`({
    alert: document.querySelector('[role="alert"]')?.textContent ?? null,
    nav: !!document.querySelector("nav"), main: !!document.querySelector("main"),
    shell: !!document.querySelector('[aria-label="embedded shell"]'),
    route: /something went wrong/.test(document.body.innerText) })`);
  tab.errors.length = 0;
  check(
    "the shell is replaced by a notice, and the page behind it is still there",
    /embedded shell hit an error/.test(state.alert ?? "") &&
      state.nav &&
      state.main &&
      !state.shell &&
      !state.route,
    state,
  );
  // The shell's input had focus; it goes to the notice, not to the page.
  const lost = await tab.evaluate(FOCUS_AT);
  check("focus moves onto the notice", lost === "alert", { lost });
  // The notice's first button (try again) has focus; Enter presses it.
  await tab.key("Enter");
  await sleep(400);
  const retried = await tab.evaluate(FOCUS_AT);
  tab.errors.length = 0;
  check("try again with the cause still there leaves focus on the notice", retried === "alert", {
    retried,
  });
  await tab.click(
    `[...document.querySelectorAll('[role="alert"] button')].find((b) => b.textContent === "close")`,
  );
  await sleep(300);
  check(
    "its close button puts the notice away",
    !!state.alert && !(await tab.evaluate(`!!document.querySelector('[role="alert"]')`)),
  );
  const closed = await tab.evaluate(FOCUS_AT);
  check("closing the notice leaves focus somewhere, not on the page", closed !== "BODY", {
    closed,
  });
});

// Drops only the errors a poisoned built-in caused ("boom"), so any other error in the case
// still fails "no console errors".
const dropBoom = (tab) => {
  const keep = tab.errors.filter((e) => !/boom/.test(String(e)));
  tab.errors.length = 0;
  tab.errors.push(...keep);
};

// Terminal mode has a boundary of its own: a render error there swaps it for a notice in the
// same place, with a way back to the gui, instead of the route's error page.
await run(
  "a terminal-mode render error stays in terminal mode (1291×808)",
  DESKTOP,
  async (tab) => {
    await tab.go("#home");
    await tab.key("`");
    await sleep(400);
    await tab.send("Input.insertText", { text: "./app --mode terminal" });
    await tab.key("Enter");
    const term = await tab.evaluate(`(async () => { for (let t = 0; t < 4000; t += 100) {
      if (document.querySelector('[data-mode]')?.dataset.mode === "term") return "term";
      await new Promise((r) => setTimeout(r, 100)); } return document.querySelector('[data-mode]')?.dataset.mode; })()`);
    check("terminal mode is on before the error", term === "term", { term });
    await tab.evaluate(`(() => { const j = Array.prototype.join; window.__join = j;
    Array.prototype.join = function (...a) { if (this[0] === "projects" && this.length === 1) throw new Error("boom"); return j.apply(this, a); }; })()`);
    // The working directory changes, so terminal mode's title bar renders its path and throws.
    await tab.send("Input.insertText", { text: "cd projects" });
    await tab.key("Enter");
    await sleep(500);
    const state = await tab.evaluate(`({
    alert: document.querySelector('[role="alert"]')?.textContent ?? null,
    route: /something went wrong/.test(document.body.innerText) })`);
    dropBoom(tab);
    check(
      "terminal mode is replaced by a notice, not the route's error page",
      /terminal mode hit an error/.test(state.alert ?? "") && !state.route,
      state,
    );
    const lost = await tab.evaluate(FOCUS_AT);
    check("focus moves onto the notice", lost === "alert", { lost });
    await tab.evaluate(`Array.prototype.join = window.__join`);
    await tab.key("Enter");
    await sleep(500);
    const recovered = await tab.evaluate(`({ at: ${FOCUS_AT},
      prompt: document.activeElement === document.querySelector('[data-mode="term"] input') })`);
    check(
      "try again once the cause is gone brings terminal mode back with focus on its prompt",
      recovered.prompt,
      recovered,
    );
    // Back to the notice, to try its way back to the gui: home, then into projects again.
    await tab.send("Input.insertText", { text: "cd .." });
    await tab.key("Enter");
    await sleep(300);
    await tab.evaluate(`(() => { const j = window.__join;
    Array.prototype.join = function (...a) { if (this[0] === "projects" && this.length === 1) throw new Error("boom"); return j.apply(this, a); }; })()`);
    await tab.send("Input.insertText", { text: "cd projects" });
    await tab.key("Enter");
    await sleep(500);
    dropBoom(tab);
    await tab.evaluate(`Array.prototype.join = window.__join`);
    await tab.click(
      `[...document.querySelectorAll('[role="alert"] button')].find((b) => b.textContent === "back to gui")`,
    );
    await sleep(800);
    const gui = await tab.evaluate(`({ mode: document.querySelector('[data-mode]')?.dataset.mode,
    nav: !!document.querySelector("nav"), main: !!document.querySelector("main"),
    alert: !!document.querySelector('[role="alert"]') })`);
    check(
      "its back to gui button brings the gui back",
      gui.mode === "gui" && gui.nav && gui.main && !gui.alert,
      gui,
    );
  },
);

// The hero's egg has a boundary of its own too: a render error in its frame swaps the frame for a
// notice and the rest of the page stays. The frame is made to throw as it mounts on the client
// (leaving a project for home), by refusing its aria-label. Pressing the egg's keys with no frame
// must not throw from the game loop; try again while the cause remains shows the notice again,
// with one attempt per click; and once the cause is gone, try again brings a working frame back.
await run("an egg render error stays in the egg (1291×808)", DESKTOP, async (tab) => {
  await tab.go("projects/recall/");
  await sleep(800);
  await tab.evaluate(`(() => { const s = Element.prototype.setAttribute; window.__setAttr = s;
    Element.prototype.setAttribute = function (n, v) { if (n === "aria-label" && String(v).startsWith("ascii egg minigame")) { window.__throws = (window.__throws ?? 0) + 1; throw new Error("boom"); } return s.call(this, n, v); }; })()`);
  await tab.key("Escape");
  await sleep(1500);
  const FRAME = `document.querySelector('pre[role="img"]')`;
  const state = await tab.evaluate(`({
    alert: document.querySelector('[role="alert"]')?.textContent ?? null,
    frame: !!${FRAME}, panel: !!document.querySelector("[data-egg]"),
    nav: !!document.querySelector("nav"), main: !!document.querySelector("main"),
    route: /something went wrong/.test(document.body.innerText) })`);
  dropBoom(tab);
  check(
    "the frame is replaced by a notice, and the page around it is still there",
    /the egg minigame hit an error/.test(state.alert ?? "") &&
      !state.frame &&
      state.panel &&
      state.nav &&
      state.main &&
      !state.route,
    state,
  );
  // Leaving the project lands on #projects; the egg is in the hero, above.
  await tab.evaluate(`document.querySelector("[data-egg]").scrollIntoView({ block: "center" })`);
  await sleep(400);
  await tab.click(`document.querySelector("[data-egg]")`);
  await tab.key("Enter");
  await tab.key("Enter");
  // The heating phase lasts seconds; wait for its text rather than a fixed time.
  const hero =
    await tab.evaluate(`(async () => { const h = () => document.querySelector('[data-sec="0"]').innerText;
    for (let t = 0; t < 4000; t += 100) { if (/rolling boil|heating/.test(h())) break;
      await new Promise((r) => setTimeout(r, 100)); } await new Promise((r) => setTimeout(r, 500)); return h(); })()`);
  check(
    "the round starts with no frame, and its game loop throws nothing",
    /rolling boil|heating/.test(hero) && tab.errors.length === 0,
    { hero: hero.slice(0, 300), errors: tab.errors.map((e) => String(e).slice(0, 160)) },
  );
  const TRY = `[...document.querySelectorAll('[role="alert"] button')].find((b) => b.textContent === "try again")`;
  const before = await tab.evaluate(`window.__throws`);
  await tab.click(TRY);
  await sleep(500);
  const again = await tab.evaluate(`({ alerts: document.querySelectorAll('[role="alert"]').length,
    frame: !!${FRAME}, throws: window.__throws - ${before} })`);
  dropBoom(tab);
  check(
    "try again while the cause remains shows the notice again, after one attempt",
    again.alerts === 1 && !again.frame && again.throws >= 1 && again.throws <= 2,
    again,
  );
  const retried = await tab.evaluate(FOCUS_AT);
  check(
    "a click on try again leaves focus alone, not moved onto the new notice",
    retried === "BODY",
    {
      retried,
    },
  );
  await tab.evaluate(`Element.prototype.setAttribute = window.__setAttr`);
  // Activated the way a screen reader does (a click with no pointer: detail 0), with keyboard
  // mode off since the mouse click above: focus is still put back in the hero.
  const kbd = await tab.evaluate(`document.documentElement.classList.contains("kbd")`);
  check("keyboard mode is off before the screen-reader style try again", !kbd);
  await tab.evaluate(`${TRY}.click()`);
  await sleep(800);
  const back = await tab.evaluate(`({ frame: !!${FRAME},
    text: (${FRAME}?.textContent ?? "").trim().length,
    alert: !!document.querySelector('[role="alert"]') })`);
  check(
    "try again brings back a frame with the egg drawn in it",
    back.frame && back.text > 0 && !back.alert,
    back,
  );
  const recovered = await tab.evaluate(`document.activeElement?.matches("h1[data-head]")`);
  check("try again without a pointer puts focus on the hero's heading", recovered);
});

await run(
  "a render error nothing catches reaches the route's error page (1291×808)",
  DESKTOP,
  async (tab) => {
    await tab.go("#projects");
    await tab.evaluate(`(() => { const f = Array.prototype.filter;
    Array.prototype.filter = function (...a) { if (this[0]?.slug) throw new Error("boom"); return f.apply(this, a); }; })()`);
    await tab.key("f"); // the folder filter changes, so the project list renders again
    await sleep(800);
    const page = await tab.evaluate(`({
    title: document.querySelector("h1")?.textContent ?? null,
    links: [...document.querySelectorAll("main a")].map((a) => [a.textContent, a.getAttribute("href")]),
    retry: !![...document.querySelectorAll("main button")].find((b) => b.textContent === "try again"),
    nav: !!document.querySelector("nav") })`);
    tab.errors.length = 0;
    check(
      "the page says so and offers home, the resume and contact",
      page.title === "something went wrong" &&
        page.retry &&
        !page.nav &&
        page.links.length === 3 &&
        /\/$/.test(page.links[0][1]) &&
        /\/resume\/$/.test(page.links[1][1]) &&
        /^mailto:/.test(page.links[2][1]),
      page,
    );
  },
);

// The egg's rules card is a dialog with real buttons (proceed, close), its trigger points at it,
// its "any key" line names the keys that really proceed (Tab doesn't), and dismissing it hands
// focus back (to the rules chip, which opened it).
const RULES = `document.querySelector('[role="dialog"][aria-label="how to play"]')`;
const RULES_STATE = `(() => { const d = ${RULES}, chip = document.querySelector('[data-key="i"]');
  return { open: !!d, id: d?.id ?? null, buttons: d ? [...d.querySelectorAll("button")].map((b) => b.textContent.trim()) : [],
    go: d?.querySelector("div:last-child")?.innerText ?? null,
    chip: chip ? { controls: chip.getAttribute("aria-controls"), expanded: chip.getAttribute("aria-expanded") } : null,
    focusOnChip: !!chip && document.activeElement === chip, focusInCard: !!d && d.contains(document.activeElement) || document.activeElement === d };
})()`;
await run(
  "the egg's rules card has buttons, a linked trigger and returns focus (1291×808)",
  DESKTOP,
  async (tab) => {
    await tab.go("#home");
    await tab.click(`document.querySelector("[data-egg]")`);
    await sleep(500);
    const first = await tab.evaluate(RULES_STATE);
    check(
      "the first-round card offers proceed and close buttons, and its keys line is true",
      first.open &&
        first.id === "egg-rules" &&
        first.buttons.join() === "proceed,close" &&
        /enter, space or any character key to/.test(first.go ?? ""),
      first,
    );
    await tab.key("Tab");
    check(
      "Tab does not proceed, as the line says",
      (await tab.evaluate(RULES_STATE)).open === true,
    );
    await tab.key("x");
    await sleep(500);
    check("a character key does", (await tab.evaluate(RULES_STATE)).open === false);
    await tab.evaluate(`document.activeElement.blur()`);
    await tab.key("i");
    await sleep(300);
    const opened = await tab.evaluate(RULES_STATE);
    check(
      "the rules chip points at the card it opened",
      opened.open &&
        opened.buttons.join() === "close" &&
        opened.chip?.controls === "egg-rules" &&
        opened.chip.expanded === "true" &&
        opened.focusInCard,
      opened,
    );
    await tab.key("Escape");
    await sleep(300);
    const esc = await tab.evaluate(RULES_STATE);
    check("Esc closes it and focus goes back to the chip", !esc.open && esc.focusOnChip, esc);
    await tab.click(`document.querySelector('[data-key="i"]')`);
    await sleep(300);
    await tab.click(`${RULES}.querySelector("button")`);
    await sleep(300);
    const closed = await tab.evaluate(RULES_STATE);
    check(
      "its close button closes it and focus goes back to the chip",
      !closed.open && closed.focusOnChip,
      closed,
    );
  },
);

// The email address is visible text (the bottom bar only had it in a hover tip), selectable, with
// a copy button that says what happened and the mailto link kept. Compared against the link's own
// href, so no address is written in this file.
for (const [label, view, mobile] of [
  ["1291×808", DESKTOP],
  ["390×844, touch", PHONE, true],
]) {
  await run(
    `the contact address is visible and copyable (${label})`,
    { ...view, mobile },
    async (tab) => {
      await tab.go("#skills");
      await tab.evaluate(
        `document.querySelector("[data-contact-address]")?.scrollIntoView({ block: "center" })`,
      );
      await sleep(500);
      const read = () =>
        tab.evaluate(`(() => { const a = document.querySelector("[data-contact-address]"), b = document.querySelector("[data-contact-copy]");
        if (!a || !b) return null;
        const r = a.getBoundingClientRect(), br = b.getBoundingClientRect();
        return { text: a.textContent, href: a.getAttribute("href"), select: getComputedStyle(a).userSelect,
          shown: r.width > 0 && r.bottom <= innerHeight && br.height >= 24, button: b.textContent.trim(), status: document.querySelector("[data-contact-copy] ~ [role=status]")?.textContent ?? "" };
      })()`);
      const before = await read();
      check(
        "the address shows as text, selectable, and keeps its mailto",
        before &&
          before.shown &&
          before.text.includes("@") &&
          before.href === "mailto:" + before.text &&
          before.select !== "none",
        before,
      );
      await tab.evaluate(
        `window.__copied = null; Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: (t) => { window.__copied = t; return Promise.resolve(); } } })`,
      );
      await (mobile ? tab.tap : tab.click)(`document.querySelector("[data-contact-copy]")`);
      await sleep(300);
      const done = await read();
      check(
        "copy writes the address and says copied",
        (await tab.evaluate("window.__copied")) === before?.text &&
          done?.button === "copied" &&
          /copied/.test(done.status),
        done,
      );
      // A second copy while the note shows restarts the 2s timer and re-announces: the live region
      // empties, then says it again, so the repeat is new text rather than an unchanged one.
      await sleep(1500);
      await tab.evaluate(`(() => { const r = document.querySelector("[data-contact-copy] ~ [role=status]");
        window.__said = []; new MutationObserver(() => window.__said.push(r.textContent))
          .observe(r, { childList: true, characterData: true, subtree: true }); })()`);
      await (mobile ? tab.tap : tab.click)(`document.querySelector("[data-contact-copy]")`);
      await sleep(1000);
      const again = await read();
      const said = await tab.evaluate("window.__said");
      check(
        "a second copy restarts the timer (still showing past the first one's 2s) and re-announces",
        again?.button === "copied" &&
          said.indexOf("") >= 0 &&
          said.slice(said.indexOf("")).includes("email address copied") &&
          again.status === "email address copied",
        { done, again, said },
      );
      await sleep(2300);
      check("the note goes away on its own", (await read())?.button === "copy");
      await tab.evaluate(
        `Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined })`,
      );
      await (mobile ? tab.tap : tab.click)(`document.querySelector("[data-contact-copy]")`);
      await sleep(300);
      const failed = await read();
      check(
        "with no clipboard it says the copy failed",
        /copy failed/.test(failed?.button ?? ""),
        failed,
      );
    },
  );
}

// Document structure for assistive tech: the hero's h1 is the first heading (its frame label is a
// decoration), the experience rows are an accordion (a button inside a heading that controls its
// region), and terminal mode has a main landmark holding the shell.
await run("headings, accordion and landmarks (1291×808)", DESKTOP, async (tab) => {
  await tab.go("#home");
  const heads = await tab.evaluate(
    `[...document.querySelectorAll("h1, h2, h3")].slice(0, 3).map((h) => h.tagName)`,
  );
  const named = await tab.evaluate(
    `document.querySelector("section#home")?.getAttribute("aria-labelledby") && document.getElementById(document.querySelector("section#home").getAttribute("aria-labelledby"))?.getAttribute("aria-label")`,
  );
  check(
    "the first heading is the h1, and the hero section is still named",
    heads[0] === "H1" && named === "~/danny",
    { heads, named },
  );
  await tab.evaluate(`document.getElementById("experience").scrollIntoView()`);
  await sleep(500);
  const closed =
    await tab.evaluate(`(() => { const b = document.querySelector('[data-exprow="0"] button');
    return { inHeading: b?.parentElement.tagName, expanded: b?.getAttribute("aria-expanded"), controls: b?.getAttribute("aria-controls") }; })()`);
  await tab.click(`document.querySelector('[data-exprow="0"] button')`);
  await sleep(400);
  const open =
    await tab.evaluate(`(() => { const b = document.querySelector('[data-exprow="0"] button'), r = document.getElementById(b?.getAttribute("aria-controls") ?? "");
    return { expanded: b?.getAttribute("aria-expanded"), role: r?.getAttribute("role"), named: r?.getAttribute("aria-labelledby") === b?.id, text: r?.innerText.length > 0 }; })()`);
  check(
    "each experience row is a button in a heading that, opened, controls a named region",
    closed.inHeading === "H3" &&
      closed.expanded === "false" &&
      !closed.controls &&
      open.expanded === "true" &&
      open.role === "region" &&
      open.named &&
      open.text,
    { closed, open },
  );
  await tab.key("`");
  await sleep(400);
  await tab.send("Input.insertText", { text: "./app --mode terminal" });
  await tab.key("Enter");
  await sleep(1200);
  const term = await tab.evaluate(
    `(() => { const m = document.querySelectorAll('main, [role="main"]'); return { mains: m.length, term: m[0]?.dataset.mode, holdsInput: !!m[0]?.querySelector("input, textarea") }; })()`,
  );
  check(
    "terminal mode has one main landmark holding its prompt",
    term.mains === 1 && term.term === "term" && term.holdsInput,
    term,
  );
});

// Proceeding into the game must not hand focus to the rules chip (the card's focus-restore is
// for dismissing it): the chip, a button, would eat Enter/Space, which have to crack the egg.
await run(
  "proceeding from the rules card leaves focus off the rules chip (1291×808)",
  DESKTOP,
  async (tab) => {
    await tab.go("#home");
    await tab.click(`document.querySelector("[data-egg]")`);
    await sleep(500);
    await tab.key("x");
    await sleep(600);
    const after = await tab.evaluate(RULES_STATE);
    check(
      "the card is gone and the chip does not hold focus",
      !after.open && !after.focusOnChip,
      after,
    );
  },
);

// Esc on the first-round card resets the egg (stage 0 → 0), a dismissal, so focus comes back.
// The rules card opened mid-round stays up while the round moves on by itself (the simmer turns
// into the cook, stage 1 → 2, 4.3 s in: SIMMER_MS + ROLL_MS + ROLL_HOLD_MS + READY_MS +
// START_HOLD_MS in useEggGame.js). Dismissing it then must still hand focus back rather than
// leave it on body, and Enter must still pull the eggs (focus put back isn't Tab focus).
await run(
  "dismissing the rules card after the round moved on returns focus (1291×808)",
  DESKTOP,
  async (tab) => {
    await tab.go("#home");
    await tab.click(`document.querySelector("[data-egg]")`);
    await sleep(500);
    await tab.key("Escape");
    await sleep(300);
    const reset = await tab.evaluate(RULES_STATE);
    check(
      "Esc on the first-round card puts it away and focus goes to the chip",
      !reset.open && reset.focusOnChip,
      reset,
    );
    await tab.click(`document.querySelector("[data-egg]")`);
    await sleep(300);
    await tab.evaluate(`document.activeElement.blur()`);
    await tab.key("i");
    await sleep(300);
    const opened = await tab.evaluate(RULES_STATE);
    check("[i] opens the card during the simmer", opened.open && opened.focusInCard, opened);
    const cooking = await tab.evaluate(`(async () => {
      for (const t0 = performance.now(); performance.now() - t0 < 8000; ) {
        if (document.querySelector("[data-egg]")) return true;
        await new Promise((r) => setTimeout(r, 50));
      }
      return false;
    })()`);
    check("the round moves on to the cook with the card up", cooking);
    await tab.key("Escape");
    await sleep(300);
    const esc = await tab.evaluate(`(() => ({ ...${RULES_STATE},
      active: document.activeElement === document.body ? "body" : document.activeElement?.outerHTML.slice(0, 60) }))()`);
    check(
      "Esc closes it and focus goes back to the chip, not body",
      !esc.open && esc.focusOnChip,
      esc,
    );
    await tab.key("Enter");
    await sleep(300);
    const pulled = await tab.evaluate(
      `({ card: !!${RULES}, pull: !!document.querySelector("[data-egg]") })`,
    );
    check("Enter still pulls the eggs (the card stays shut)", !pulled.card && !pulled.pull, pulled);
  },
);

// The other branch: pulling the eggs with that card still up (Enter puts it away and moves the
// round on in one go) is proceeding, not dismissing, so focus stays off the chip. Enter during the
// simmer has nothing to proceed to: it only puts the card away, and focus goes back to the chip.
await run(
  "pulling the eggs with the rules card up leaves focus off the rules chip (1291×808)",
  DESKTOP,
  async (tab) => {
    await tab.go("#home");
    await tab.click(`document.querySelector("[data-egg]")`);
    await sleep(500);
    await tab.key("x");
    await sleep(300);
    await tab.evaluate(`document.activeElement.blur()`);
    await tab.key("i");
    await sleep(300);
    await tab.key("Enter");
    await sleep(300);
    const simmer = await tab.evaluate(
      `({ ...${RULES_STATE}, pull: !!document.querySelector("[data-egg]") })`,
    );
    check(
      "Enter during the simmer only puts the card away, and focus goes back to the chip",
      !simmer.open && !simmer.pull && simmer.focusOnChip,
      simmer,
    );
    await tab.key("i");
    await sleep(300);
    const cooking = await tab.evaluate(`(async () => {
      for (const t0 = performance.now(); performance.now() - t0 < 8000; ) {
        if (document.querySelector("[data-egg]")) return !!${RULES};
        await new Promise((r) => setTimeout(r, 50));
      }
      return false;
    })()`);
    check("the round reaches the cook with the card up", cooking);
    await tab.key("Enter");
    await sleep(300);
    const after = await tab.evaluate(
      `({ ...${RULES_STATE}, pull: !!document.querySelector("[data-egg]") })`,
    );
    check(
      "Enter puts the card away, pulls the eggs and leaves the chip unfocused",
      !after.open && !after.pull && !after.focusOnChip,
      after,
    );
  },
);

/* ---------- project media ---------- */

// A project's pictures sit under its bullets behind an ASCII cover (a canvas over the <picture>)
// that uncovers once the still is scrolled into view, blank cells first and the densest ink
// last, in steps; the picture then stays. Read off the canvas: alpha 0 is an uncovered cell.
const MEDIA_STILL = `document.querySelector('section[aria-label="media"] [data-phase]')`;
const COVER = `(() => {
  const s = ${MEDIA_STILL}, c = s.querySelector("canvas"), img = s.querySelector("img");
  const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
  // The theme's --bg, as the cover was filled with it.
  const bg = getComputedStyle(c).getPropertyValue("--bg").trim().slice(1);
  const [r0, g0, b0] = [0, 2, 4].map((i) => parseInt(bg.slice(i, i + 2), 16));
  let clear = 0, ink = 0, minAlpha = 255;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < minAlpha) minAlpha = d[i + 3];
    if (d[i + 3] === 0) clear++;
    else if (Math.abs(d[i] - r0) + Math.abs(d[i + 1] - g0) + Math.abs(d[i + 2] - b0) > 120) ink++;
  }
  return {
    phase: s.dataset.phase,
    frac: +(clear / (d.length / 4)).toFixed(2),
    minAlpha,
    ink,
    imgOpacity: getComputedStyle(img).opacity,
    coverShown: getComputedStyle(c).display !== "none",
    alt: img.alt,
    below: s.getBoundingClientRect().top >= innerHeight,
  };
})()`;
const IMAGE = `(() => { const i = ${MEDIA_STILL}.querySelector("img");
  return { complete: i.complete, width: i.naturalWidth }; })()`;
const INTO_VIEW = `${MEDIA_STILL}.scrollIntoView({ block: "center" })`;
// Scroll to the still and read the cover every 25ms for `ms`: each distinct partial state.
const SEEN = (ms) => `(async () => {
  const seen = new Map(), t0 = performance.now();
  ${INTO_VIEW};
  while (performance.now() - t0 < ${ms}) {
    const st = ${COVER};
    if (st.coverShown && st.frac > 0 && st.ink > 0 && st.phase !== "done") seen.set(st.frac, st.ink);
    await new Promise((r) => setTimeout(r, 25));
  }
  return JSON.stringify([...seen]);
})()`;
// Load a project with its first still below the window, so nothing has uncovered yet.
const mediaPage = async (tab, slug = "crapos") => {
  await tab.go(`projects/${slug}/`, 3500);
  const st = await tab.evaluate(COVER);
  check("premise: the still is below the window and covered", st.below && st.phase === "idle", st);
  return st;
};
// Short, so a project's first still starts below the window.
const SHORT = { ...DESKTOP, height: 300 };

await run(
  "project media: the ASCII cover stays until the still is scrolled into view, then goes (1291×300)",
  SHORT,
  async (tab) => {
    const before = await mediaPage(tab);
    check(
      "the cover is drawn, opaque everywhere (ink, no uncovered cell), over the picture",
      before.ink > 200 && before.frac === 0 && before.minAlpha === 255 && before.coverShown,
      before,
    );
    check("the picture has alt text", before.alt.length > 10, before);
    await tab.evaluate(INTO_VIEW);
    await sleep(1400);
    const after = await tab.evaluate(COVER);
    check(
      "scrolling to it uncovers it, with no pointer or focus",
      after.phase === "done" && after.imgOpacity === "1" && !after.coverShown,
      after,
    );
    await tab.evaluate(`scrollTo(0, 0)`);
    await sleep(300);
    await tab.evaluate(INTO_VIEW);
    await sleep(300);
    const later = await tab.evaluate(COVER);
    check(
      "and it stays uncovered after scrolling away and back",
      later.phase === "done" && !later.coverShown,
      later,
    );
    check(
      "there is nothing to press: the still is not a Tab stop",
      (await tab.evaluate(`${MEDIA_STILL}.tabIndex`)) === -1,
    );
  },
);

await run(
  "project media: the reveal goes in steps, blank cells first and the ink last (1291×300)",
  SHORT,
  async (tab) => {
    const before = await mediaPage(tab);
    const seen = JSON.parse(await tab.evaluate(SEEN(1500)));
    check(
      "it passes through a few partial states (6 steps, at most 5 between)",
      seen.length >= 3 && seen.length <= 5,
      { seen },
    );
    check(
      "the blank cells go first: the first step leaves the drawing whole",
      seen[0]?.[1] >= before.ink * 0.97,
      { ink: before.ink, seen },
    );
    check(
      "then the ink thins out step by step",
      seen.slice(1).every((s, i) => s[1] < seen[i][1]),
      { seen },
    );
  },
);

await run(
  "project media: a sliver of a still on screen doesn't uncover it (1291×300)",
  SHORT,
  async (tab) => {
    await mediaPage(tab);
    // Leave a tenth of it above the bottom bar.
    await tab.evaluate(`(() => { const r = ${MEDIA_STILL}.getBoundingClientRect();
      const bar = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--bar-h"));
      scrollBy(0, r.top - (innerHeight - bar) + r.height / 10); })()`);
    await sleep(1400);
    const st = await tab.evaluate(COVER);
    const share = await tab.evaluate(`(() => { const r = ${MEDIA_STILL}.getBoundingClientRect();
      const bar = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--bar-h"));
      return (innerHeight - bar - r.top) / r.height; })()`);
    check("premise: about a tenth of it shows above the bar", share > 0.05 && share < 0.15, share);
    const img = await tab.evaluate(IMAGE);
    check("premise: its picture has arrived", img.complete && img.width > 0, img);
    check("and it stays covered", st.phase === "idle" && st.frac === 0, st);
  },
);

await run(
  "project media: under reduced motion the reveal is three coarse steps (1291×300, reduced motion)",
  { ...REDUCED, height: 300 },
  async (tab) => {
    await mediaPage(tab);
    const seen = JSON.parse(await tab.evaluate(SEEN(1500)));
    const end = await tab.evaluate(COVER);
    check(
      "at most two partial states between covered and uncovered",
      seen.length >= 1 && seen.length <= 2,
      { seen },
    );
    check("and it still ends uncovered", end.phase === "done" && end.imgOpacity === "1", end);
  },
);

await run(
  "project media: a still hidden behind a sticky bar stays covered (390×844, touch)",
  { ...PHONE, mobile: true },
  async (tab) => {
    await mediaPage(tab);
    // Over a fifth of it inside the window, all of that under the bar.
    const at = await tab.evaluate(`(() => { const r = ${MEDIA_STILL}.getBoundingClientRect();
      const bar = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--bar-h"));
      scrollBy(0, r.top - (innerHeight - bar));
      const now = ${MEDIA_STILL}.getBoundingClientRect();
      return { inWindow: (innerHeight - now.top) / now.height, bar }; })()`);
    await sleep(1400);
    const st = await tab.evaluate(COVER);
    check("premise: a fifth or more of it is in the window, behind the bar", at.inWindow > 0.2, at);
    const img = await tab.evaluate(IMAGE);
    check("premise: its picture has arrived", img.complete && img.width > 0, img);
    check("and it stays covered", st.phase === "idle" && st.frac === 0, st);
    // The same under the nav. The still is last on its page, so give the page room to go.
    await tab.evaluate(`document.body.style.paddingBottom = "100vh"`);
    const top = await tab.evaluate(`(() => { const r = ${MEDIA_STILL}.getBoundingClientRect();
      const nav = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--nav-h"));
      scrollBy(0, r.bottom - nav);
      const now = ${MEDIA_STILL}.getBoundingClientRect();
      return { inWindow: now.bottom / now.height, bottom: now.bottom, nav }; })()`);
    await sleep(1400);
    const under = await tab.evaluate(COVER);
    check(
      "premise: a fifth or more of it is in the window, behind the nav",
      top.inWindow > 0.2 && top.bottom <= top.nav + 1,
      top,
    );
    check("and there too it stays covered", under.phase === "idle" && under.frac === 0, under);
  },
);

// herdr bridge's phone picture in one column: a fifth of it is more than fits between the bars.
await run(
  "project media: a still too tall for a short window uncovers too (740×1000 turned to 740×320, touch)",
  { width: 740, height: 1000, mobile: true },
  async (tab) => {
    await tab.go("projects/herdr-bridge/", 3500);
    const TALL_STILL = `document.querySelectorAll('section[aria-label="media"] [data-phase]')[1]`;
    const before = await tab.evaluate(`${TALL_STILL}.dataset.phase`);
    check("premise: it is covered before it is scrolled to", before === "idle", before);
    await tab.send("Emulation.setDeviceMetricsOverride", {
      width: 740,
      height: 320,
      deviceScaleFactor: 1,
      mobile: true,
    });
    await sleep(300);
    const fit = await tab.evaluate(`(() => { const cs = getComputedStyle(document.documentElement);
      const px = (v) => parseFloat(cs.getPropertyValue(v));
      ${TALL_STILL}.scrollIntoView({ block: "center" });
      return (innerHeight - px("--nav-h") - px("--bar-h")) / ${TALL_STILL}.offsetHeight; })()`);
    check("premise: a fifth of it doesn't fit between the bars", fit < 0.2, fit);
    await sleep(1400);
    const after = await tab.evaluate(`${TALL_STILL}.dataset.phase`);
    check("and it uncovers", after === "done", after);
  },
);

await run(
  "project media: a picture that fails to load keeps its drawing (1291×300)",
  SHORT,
  async (tab) => {
    await tab.send("Network.enable");
    await tab.send("Network.setBlockedURLs", { urls: ["*/Portfolio/media/*"] });
    await mediaPage(tab);
    await tab.evaluate(INTO_VIEW);
    await sleep(1400);
    const st = await tab.evaluate(COVER);
    const img = await tab.evaluate(IMAGE);
    check("premise: the picture was asked for and failed", img.complete && img.width === 0, img);
    check("and it stays covered", st.phase === "idle" && st.frac === 0, st);
  },
);

await run(
  "project media: the drawing stays up while the picture is still loading (1291×300)",
  SHORT,
  async (tab) => {
    // Paused requests wait until the domain is disabled again.
    await tab.send("Fetch.enable", { patterns: [{ urlPattern: "*/Portfolio/media/*" }] });
    await mediaPage(tab);
    await tab.evaluate(INTO_VIEW);
    await sleep(1400);
    const held = await tab.evaluate(COVER);
    check(
      "on screen with no picture yet: still covered",
      held.phase === "idle" && held.frac === 0,
      held,
    );
    await tab.evaluate(`scrollTo(0, 0)`);
    await sleep(300);
    await tab.send("Fetch.disable");
    await sleep(2000);
    const away = await tab.evaluate(COVER);
    check(
      "it arrives after the still has scrolled away: still covered",
      away.below && away.phase === "idle",
      away,
    );
    const img = await tab.evaluate(IMAGE);
    check("premise: the picture had arrived by then", img.complete && img.width > 0, img);
    await tab.evaluate(INTO_VIEW);
    await sleep(1400);
    const after = await tab.evaluate(COVER);
    check("and it uncovers once scrolled back to", after.phase === "done", after);
  },
);

await run(
  "project media: a project with two pictures shows a lead and a row, on a phone each full width (390×844, touch)",
  { ...PHONE, mobile: true },
  async (tab) => {
    await tab.go("projects/anifriend/", 3500);
    const st = await tab.evaluate(`(() => {
      const bs = [...document.querySelectorAll('section[aria-label="media"] [data-phase]')];
      const w = document.querySelector('[data-page]')?.getBoundingClientRect().width ?? innerWidth;
      return { n: bs.length, widths: bs.map((b) => Math.round(b.getBoundingClientRect().width)),
        over: document.documentElement.scrollWidth - innerWidth };
    })()`);
    check("two pictures", st.n === 2, st);
    check(
      "each is as wide as the other on a phone (one column)",
      st.widths[0] === st.widths[1],
      st,
    );
    check("and the page doesn't scroll sideways", st.over <= 0, st);
    await tab.evaluate(INTO_VIEW);
    await sleep(1400);
    const after = await tab.evaluate(COVER);
    check(
      "scrolling to the first one uncovers it",
      after.phase === "done" && after.imgOpacity === "1",
      after,
    );
  },
);

const PAIR = `(() => {
  const r = [...document.querySelectorAll('section[aria-label="media"] [data-phase]')].map((b) =>
    b.getBoundingClientRect());
  return { n: r.length, top: r.map((x) => Math.round(x.top)), w: r.map((x) => Math.round(x.width)),
    h: r.map((x) => Math.round(x.height)), over: document.documentElement.scrollWidth - innerWidth };
})()`;
await run(
  "project media: side by side pictures share a row and a height (1291×808)",
  DESKTOP,
  async (tab) => {
    await tab.go("projects/herdr-bridge/", 3500);
    const st = await tab.evaluate(PAIR);
    check("two pictures on one row", st.n === 2 && st.top[0] === st.top[1], st);
    check("as tall as each other", Math.abs(st.h[0] - st.h[1]) <= 2, st);
    check("and the page doesn't scroll sideways", st.over <= 0, st);
  },
);
await run(
  "project media: side by side pictures stack on a phone (390×844, touch)",
  { ...PHONE, mobile: true },
  async (tab) => {
    await tab.go("projects/herdr-bridge/", 3500);
    const st = await tab.evaluate(PAIR);
    check(
      "one column, each as wide as the other",
      st.n === 2 && st.top[1] > st.top[0] && st.w[0] === st.w[1],
      st,
    );
    check("and the page doesn't scroll sideways", st.over <= 0, st);
  },
);

await run(
  "project media: a private project shows the locked message and why, with nothing to open (1291×808)",
  DESKTOP,
  async (tab) => {
    await tab.go("projects/ppeo-scan/", 3500);
    await tab.evaluate(
      `document.querySelector('section[aria-label="media"]').scrollIntoView({ block: "center" })`,
    );
    await sleep(1500); // it scrambles once when scrolled into view, then locks
    const st = await tab.evaluate(`(() => {
      const s = document.querySelector('section[aria-label="media"]');
      return { buttons: s.querySelectorAll("button").length, imgs: s.querySelectorAll("img").length,
        label: s.querySelector('[role="img"]')?.getAttribute("aria-label"),
        text: s.querySelector("pre")?.textContent ?? "", cap: s.querySelector("figcaption")?.textContent ?? "" };
    })()`);
    check("no button and no image", st.buttons === 0 && st.imgs === 0, st);
    check(
      "it settles on the locked message",
      st.text.includes("[ access denied: proprietary ]"),
      st,
    );
    check(
      "with its reason shown",
      /city of waterloo/.test(st.cap) && st.label === "access denied: proprietary",
      st,
    );
  },
);

await run(
  "project media: the private placeholder scrambles as it scrolls into view, then locks (1291×808)",
  DESKTOP,
  async (tab) => {
    await tab.go("projects/ppeo-scan/", 3500);
    const r = await tab.evaluate(`(async () => {
      const pre = document.querySelector('section[aria-label="media"] pre');
      const LOCKED = "[ access denied: proprietary ]";
      const before = pre.textContent.includes(LOCKED);
      const seen = [];
      pre.closest("section").scrollIntoView({ block: "center" });
      const t0 = performance.now();
      while (performance.now() - t0 < 1600) {
        seen.push(pre.textContent.includes(LOCKED));
        await new Promise((r) => setTimeout(r, 20));
      }
      return { before, junk: seen.includes(false), end: seen.at(-1) };
    })()`);
    check("premise: it starts locked, as the static page is", r.before, r);
    check("it shows junk while it scrambles", r.junk, r);
    check("and ends locked", r.end, r);
  },
);

// The placeholder's block is 36 columns wide: on the narrowest phone the font shrinks to fit
// its box, so the message's brackets aren't clipped (a fixed 13px was ~281px in ~222px).
await run(
  "project media: the private placeholder fits its box on the narrowest phone (320×568, touch)",
  { width: 320, height: 568, mobile: true },
  async (tab) => {
    await tab.go("projects/ppeo-scan/", 3500);
    await tab.evaluate(
      `document.querySelector('section[aria-label="media"]').scrollIntoView({ block: "center" })`,
    );
    await sleep(1500);
    const st = await tab.evaluate(`(() => {
      const box = document.querySelector('section[aria-label="media"] [role="img"]');
      const pre = box.querySelector("pre"), cs = getComputedStyle(box);
      const inner = box.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      return { inner: Math.round(inner), pre: Math.round(pre.getBoundingClientRect().width),
        font: getComputedStyle(pre).fontSize, locked: pre.textContent.includes("[ access denied: proprietary ]") };
    })()`);
    check("premise: it is locked and on the narrow screen", st.locked && st.inner < 260, st);
    check("the text block is no wider than the box's inside", st.pre <= st.inner, st);
  },
);

// Turning reduced motion on while the placeholder scrambles settles it on the message (the
// scramble's timer is cancelled with the preference, so its junk frame must not stay).
await run(
  "project media: reduced motion turned on mid-scramble settles the placeholder (1291×808)",
  DESKTOP,
  async (tab) => {
    await tab.go("projects/ppeo-scan/", 3500);
    const junk = await tab.evaluate(`(async () => {
      const pre = document.querySelector('section[aria-label="media"] pre');
      pre.closest("section").scrollIntoView({ block: "center" });
      const t0 = performance.now();
      while (performance.now() - t0 < 600) {
        if (!pre.textContent.includes("[ access denied: proprietary ]")) return true;
        await new Promise((r) => setTimeout(r, 10));
      }
      return false;
    })()`);
    await tab.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: "reduce" }],
    });
    await sleep(900);
    const text = await tab.evaluate(
      `document.querySelector('section[aria-label="media"] pre').textContent`,
    );
    check("premise: the scramble was running when the preference changed", junk);
    check("and it ends on the locked message", text.includes("[ access denied: proprietary ]"), {
      text,
    });
  },
);

await run(
  "project media: under reduced motion the private placeholder is locked at once (1291×808, reduced motion)",
  REDUCED,
  async (tab) => {
    await tab.go("projects/ppeo-scan/", 3500);
    const text = await tab.evaluate(
      `document.querySelector('section[aria-label="media"] pre').textContent`,
    );
    check("locked with no scramble", text.includes("[ access denied: proprietary ]"), { text });
  },
);

await run(
  "project media: with scripts off there is no cover and the picture shows",
  DESKTOP,
  async (tab) => {
    await tab.send("Emulation.setScriptExecutionDisabled", { value: true });
    await tab.go("projects/crapos/", 2500);
    const st = await tab.evaluate(`(() => { const b = ${MEDIA_STILL}; return b ? {
      img: getComputedStyle(b.querySelector("img")).opacity,
      cover: getComputedStyle(b.querySelector("canvas")).display, scripting: matchMedia("(scripting: none)").matches } : null; })()`);
    await tab.send("Emulation.setScriptExecutionDisabled", { value: false });
    check("the media is in the static page", !!st, st);
    check(
      "the picture is visible and the cover is not",
      st?.img === "1" && st?.cover === "none",
      st,
    );
  },
);

// `cat` in the full terminal prints the same pictures as static ASCII, fitted to the line.
for (const [label, size] of [
  ["1291×808", DESKTOP],
  ["390×844, touch", { ...PHONE, mobile: true }],
]) {
  await run(
    `terminal: cat a project prints its picture as ASCII, fitted to the width (${label})`,
    size,
    async (tab) => {
      await openTerm(tab);
      await tab.evaluate(`document.querySelector('${TERM} input').focus()`);
      await tab.send("Input.insertText", { text: "cat crapos" });
      await tab.key("Enter");
      await sleep(1500);
      const st = await tab.evaluate(`(() => {
      const box = document.querySelector('${TERM} div[role="img"]');
      if (!box) return null;
      const pre = box.querySelector("pre"), lines = pre.textContent.split("\\n");
      const px = parseFloat(getComputedStyle(pre).fontSize);
      return { label: box.getAttribute("aria-label"), rows: lines.length, cols: Math.max(...lines.map((l) => l.length)),
        fit: Math.floor(box.parentElement.clientWidth / (px * 0.6)), over: pre.scrollWidth - pre.clientWidth,
        cap: box.parentElement.textContent.includes("crapos booting"), ink: /[#%@*+=]/.test(pre.textContent) };
    })()`);
      check("the picture is printed", !!st && st.label.length > 10 && st.rows > 5 && st.ink, st);
      check(
        "it fits the line (no sideways scroll, no wider than the screen allows)",
        !!st && st.cols <= st.fit && st.over <= 0,
        st,
      );
      check("with its caption", !!st && st.cap, st);
      if (size.width < 600)
        check(
          "a phone gets fewer columns than the 100 a desktop can use",
          !!st && st.cols < 70,
          st,
        );
    },
  );
}

// A project's h1 types its title in, but the exported page carries the title as text (crawlers,
// find-in-page, no script), and the page has no other heading to skip a level from (A11Y-08).
await run("project page heading: the h1 carries its title (1291×808)", DESKTOP, async (tab) => {
  await tab.go("projects/crapos/");
  const html = await tab.evaluate(`fetch(location.href).then((r) => r.text()).then((t) => {
    const hs = [...new DOMParser().parseFromString(t, "text/html").querySelectorAll("h1")];
    return hs.map((h) => ({ text: h.textContent.trim(), label: h.getAttribute("aria-label") }));
  })`);
  check(
    "the exported page has one h1, and its text is the title",
    html.length === 1 && html[0].text.length > 0 && html[0].text === html[0].label,
    html,
  );
  // The title has typed in once the h1 is no longer pending or typing and its text is its label
  // (the export already holds the title, so the text alone would pass before hydration).
  const titleTyped = async () => {
    for (let t = 0; t < 60; t++) {
      if (
        await tab.evaluate(`(() => { const h = document.querySelector("[data-detail-title]");
        return !!h && !("fx" in h.dataset) && !("typing" in h.dataset)
          && h.textContent === h.getAttribute("aria-label"); })()`)
      )
        return true;
      await sleep(100);
    }
    return false;
  };
  await titleTyped();
  const live = await tab.evaluate(`(() => {
    const hs = [...document.querySelectorAll("h1, h2, h3, h4, h5, h6")].filter((h) => h.offsetParent);
    const lv = hs.map((h) => +h.tagName[1]), h1 = document.querySelector("[data-detail-title]");
    return { lv, skip: lv.some((l, i) => i > 0 && l > lv[i - 1] + 1),
      text: h1?.textContent, label: h1?.getAttribute("aria-label") };
  })()`);
  check(
    "live: the first heading is the h1, no level is skipped, and the title has typed in",
    live.lv[0] === 1 && live.lv.filter((l) => l === 1).length === 1 && !live.skip,
    live,
  );
  check("live: the h1 shows its title", live.text === live.label, live);
  // Moving to another project types the new title: the first frame painted on the new page
  // shows neither the old title nor the whole new one. Sampled just after each paint (a task
  // queued from requestAnimationFrame runs after that frame is drawn; samples before the new
  // page's h1 exists don't count). Two ways in: the → step (the h1 is keyed by slug, so it is
  // a fresh, pending one) and Forward from the list (a step replaces the history entry, so
  // Back/Forward only reaches a project from the list).
  const moveTo = async (how, act) => {
    await tab.evaluate(`(() => { const h = () => document.querySelector("[data-detail-title]");
      window.__from = { path: location.pathname, title: h()?.getAttribute("aria-label") };
      window.__h1 = [];
      const tick = () => setTimeout(() => { window.__h1.push({ path: location.pathname,
        text: h()?.textContent, fx: h()?.dataset.fx ?? null });
        if (window.__h1.length < 240) requestAnimationFrame(tick); }, 0);
      requestAnimationFrame(tick); })()`);
    await act();
    await sleep(300);
    const done = await titleTyped();
    const st = await tab.evaluate(`(() => {
      const h1 = document.querySelector("[data-detail-title]"), title = h1?.getAttribute("aria-label");
      const after = window.__h1.filter((s) => s.path !== window.__from.path && s.text !== undefined);
      return { from: window.__from, title, text: h1?.textContent, path: location.pathname,
        first: after[0] ?? null, typing: after.some((s) => s.text !== title) };
    })()`);
    check(
      `${how}: the new project's h1 types its own title and ends on it`,
      done && st.path !== st.from.path && st.typing && st.text === st.title,
      st,
    );
    check(
      `${how}: the first frame painted shows neither the old title nor the whole new one`,
      !!st.first &&
        (st.first.fx === "pending" ||
          (st.first.text !== st.title && st.first.text !== st.from.title)),
      st,
    );
  };
  await moveTo("stepped with →", () => tab.key("ArrowRight"));
  // A step replaces the entry, so Back/Forward only reaches a project from the list: open
  // one from a row (a push), Esc back to the list (history.back), then Forward.
  await tab.go("#projects");
  await tab.gesture(120);
  await sleep(600);
  await tab.click(`document.querySelector('[data-row="1"]')`, 30);
  await titleTyped();
  await tab.key("Escape");
  await sleep(1200);
  const listed = await tab.evaluate(`!document.querySelector("[data-detail-title]")`);
  check("back on the list before Forward", listed, { listed });
  await moveTo("forward from the list", () => tab.evaluate(`history.forward()`));
});

/* ---------- done ---------- */

ws.close();
const exited = new Promise((r) => chrome.once("exit", r));
chrome.kill();
await exited;
server.close();
rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
// A filter that matches no case ran nothing: that is a failure, not a pass.
if (process.env.ONLY && ran === 0) {
  console.log(`\nONLY="${process.env.ONLY}" matches no case title`);
  process.exit(2);
}
console.log(failed ? `\n${failed} check(s) failed` : "\nall checks passed");
process.exit(failed ? 1 : 0);
