# The browser check

Read before adding or changing a case in scripts/browser-check.mjs, measuring speed, or checking on a real device. Moved from CLAUDE.md unchanged, then extended.

**Browser check** (`scripts/browser-check.mjs`, `npm run check:browser`, local only, not in `pages.yml`): serves `out/` at `/Portfolio/` (unknown paths get `404.html`, like Pages) and drives headless Chrome over the DevTools protocol, no dependencies (`CHROME=` picks another binary). It pins what node tests can't: when sections type in (scrolling down and up, the 120px offset, keyboard jumps starting their target at once, sections passed or peeking below a jump waiting, Tab, the shell's `cd`, a wrapped nav at 400px, a phone jump, the phone's one-row bars and menu at 390/360/320), no key labels on a touch screen (and the 16px prompt) and key labels on desktop, the command row (the embedded shell's on touch only: its seven commands, `cat resume.md` among them (also terminal mode's 7), a tap typing one out and running it, none of it focusing the prompt, `cd ..` first inside a folder, hidden while a keyboard is up, a typing command cancelled by Esc or by tapping output, a tapped button not staying filled; terminal mode's inside a folder, where its digits keep their commands), the intro (the reveal, Enter skipping it, scrolling during it), a smoke run (project open and back, theme, keys popup, terminal mode, deep link, 404, egg), the skills rows at 390/360/320 and their used-in line on touch, the resume page (the toolbar's layout, Esc and `cd ~` closing a tab the app opened or going home, the opener kept for the app's own tab, every page of the file drawn with ink, text layer, the file's link on top, download, zoom steps, fit, shortcuts off, fitted at 390/320, re-fit on rotation, a pinch on the page zooming the PDF while one in the toolbar is still the browser's, double-tap, Ctrl+wheel, 44px taps, key and touch flash, print through a frame or a tab) and reduced motion, and the native cursor (after a real mouse move over each kind of spot in gui and terminal mode `<html>` has `cursor-custom`, the element under the pointer computes `cursor: none` and the custom cursor shows (in the matching state where a spot has one); and when touch emulation turns on after load the system cursor comes back and the custom one hides, then takes over again when it turns off); any console error fails it. Each case gets a fresh tab (a hash-only navigation doesn't reload the page). Render errors are pinned per boundary (the embedded shell, terminal mode, the hero's egg, and the route's error page for one nothing closer catches); what each case causes and checks is in `docs/pages.md`. The 404 egg is pinned too: it rests by ~6s, a click, `r` (not with shortcuts off) and the button roll it again for up to 5s, and under reduced motion it is still with no replay.

## Writing a case

- `tab.go(path)` loads `path` fresh, even when only the hash differs (it leaves for `about:blank` first); `tab.hash(path)` is the in-page navigation, when that is what the case tests.
- The browser profile is shared, so `run()` clears the site's local and session storage before each case: a case that sets a preference (shortcuts off, the egg counter) can't leak it into the next.
- `tab.key("Enter")` sends the key with its text (`"\r"`): without it Chrome doesn't turn a press on a focused button into a click. The key table (`KEY`) lists the keys a case can press; add an entry before using a new one.
- `CHROME=` picks the binary; on macOS it falls back to Chrome, then Brave. The script closes its browser on exit and on Ctrl-C.
- `ONLY=<part of a case title>` runs the matching cases; a filter that matches none exits 2 ("matches no case title"), so a typo can't pass as "all checks passed".
- **Show the premise before trusting a result.** A case that goes red or green only means something if its setup really produced the condition: a row is off screen before the key that should bring it back, a case ran at all (`ONLY=`), a press is still held. Read the state back and make it a check, or print it in the failure detail (a stuck-press case once passed on a broken build because every row fit in the window).
- Each case has a time limit (`CASE_LIMIT_MS`, 180s): a stalled DevTools call fails that case and the run goes on. `CASE_LIMIT_MS=1` fails any case, to see it work.
- A full run takes several minutes: run it in the background, and use `ONLY=` while working on one case.
- When a page script throws, the failure now carries the page's own error text (the first line of the exception), not only the start of the expression: a selector that matched the terminal banner instead of the art wrapper showed up as `Cannot read properties of null`.
- Prove a case can fail. The `project media: the reveal goes in steps, blank cells first and the ink last` case was checked by removing the sort in `revealOrder` and rebuilding (the drawing was eaten from the first step and it failed); then it was put back.
- Don't select by CSS-module class name (`[class*="Intro-module"]`): Next 16.4 changed the generated names to `_hash_name`, and a selector that stopped matching made `openTerm` stop waiting for the intro, which then swallowed the case's keys (the egg cases failed). Use a data attribute or class the app sets itself (`html[data-loading]` while the intro plays, `boot-intro`).

## Running it reliably

- The script refuses to start beside another run or its leftover browser, and prints the `kill` command with their pids. Use it only once you know the run is a leftover, not another session's. Don't `pkill` every headless Brave: that also stops other sessions' checks and `shoot.mjs`. Don't rebuild `out/` during a run.
- Trust the `all checks passed` line, not a wrapper's exit code. Rerun a stalled case alone, twice, before blaming the change.
- In a new git worktree, run `npx npm@11.19.0 ci` first: Turbopack refuses a symlinked `node_modules`.

## Measuring speed

- Compare variants in the same session, 3-4 runs each. Absolute numbers don't carry between sessions.
- The local server sends uncompressed files and GitHub Pages sends gzip, so slow-network lab numbers overstate transfer by about 2.6x.

## Checking on real devices

- iPhone: run `node serve.mjs` in `~/mobile-test-tools`, then `cloudflared tunnel --url http://localhost:3100 --no-autoupdate`. The address is public while it runs, so stop it afterwards.
- DevTools' device toolbar emulates touch, so pointer and hover checks misreport while it is on. Turn it off (Cmd+Shift+M) first.
