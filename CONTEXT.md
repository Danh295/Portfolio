# danny hu portfolio

A terminal-styled personal portfolio: one client app with a gui mode, a terminal mode and an egg-cooking minigame. These terms are the ones the code, CLAUDE.md and TODO.MD use.

## Page

**Section**:
One of the four parts of the home page, numbered 0–3: home (hero), projects, experience, skills. In the URL it's a hash (`/Portfolio/#experience`).
_Avoid_: page, tab, panel

**Frame**:
The bordered box a section is drawn in (`SectionFrame`), with its typed header on top.
_Avoid_: card, container

**Project page**:
The detail view for one project, a real pre-rendered URL (`/Portfolio/projects/<slug>/`). It replaces the section list while it's open.
_Avoid_: modal, detail popup, project route

**Media**:
The stills under a project's bullets (at most three), each behind its **cover**. A project that can't show anything has a placeholder instead.
_Avoid_: gallery, screenshots, images (when the whole feature is meant)

**Cover**:
The ASCII drawn over a still until it is scrolled into view; it then uncovers the picture in steps, blank cells first and the densest ink last, and stays uncovered.
_Avoid_: mask, overlay, decrypt (that is how it looks, not its name)

**Popup**:
The keys popup, the more… popup or (on a phone) the menu popup, all drawn by one frame (`Popup.jsx`). While one is open it owns the keyboard and the page behind it is inert.
_Avoid_: modal, dialog, overlay (the overlay folder also holds the intro, cursor and tooltip)

**Intro**:
The boot animation, once per browser session: a boot log, then the _reveal_, which uncovers the page line by line. Deep links skip it.
_Avoid_: splash, loader

## Resume

**Resume**:
The one-page PDF. It is the original: its own picks of jobs and projects, in its own words.
_Avoid_: CV

**Resume page**:
The site's viewer for the resume, at `/Portfolio/resume/`.
_Avoid_: resume (when the viewer is meant)

**resume.md**:
The shell's text copy of the resume. It says what the resume says, which can differ from how a project page tells the same work.
_Avoid_: resume view

## Keyboard

**Stop**:
A place the j/k selection can land: a section header, a hero element (`more…`, the rules chip, the egg), or a project or experience row.
_Avoid_: focus target, item

**Selection**:
The current stop, shown inverted (no cursor) and announced by the live region. It's separate from DOM focus.
_Avoid_: focus, highlight, cursor

**Keyboard mode**:
`html.kbd`, set by any keypress and cleared by a real mouse move or any click. It pauses hover styling.
_Avoid_: keyboard focus mode

**Keys off**:
Single-character shortcuts disabled (WCAG 2.1.4), saved as `danny-keys`. Hints for one-character keys are hidden.
_Avoid_: shortcuts disabled, hotkeys off

**Jump**:
A scroll the site makes to a section or stop: the nav buttons, `1`–`4`, `h`, j/k, the shell's `cd`, a deep link, coming back from a project page. The visitor's own scrolling (wheel, trackpad, touch, scrollbar, Space/PageDown) isn't one. A jump has _landed_ once its scroll settles.
_Avoid_: navigation, programmatic scroll, snap

**Key router**:
The pure module (`src/lib/keyRouter.js`) that decides what every keydown does, from the facts of the key and the page. App only reads those facts and applies the decision.
_Avoid_: key handler, keymap, shortcut handler

**Hint**:
A visible key label next to a control: `[x]` for a one-character key (`<Hint>`, hidden with shortcuts off and on touch) or `[esc]`/`[↲]`/arrows (`<KeyLabel>`, hidden on touch only).
_Avoid_: shortcut label, badge

## Shell

**Terminal mode**:
The full-screen shell (`./app --mode terminal`), with vim.
_Avoid_: cli mode, console

**Embedded shell**:
The small shell opened over the gui with the `` ` `` key (`MiniShell`).
_Avoid_: mini terminal, popup shell

**Session**:
One shell's output, history and input. There are two: `term` and `embed`.

**Shell pane**:
The output log and the prompt under it (`ShellPane`), pinned to the latest prompt (only resume.md is shown from its start). Terminal mode and the embedded shell each frame one.
_Avoid_: console, terminal view

**Command row**:
The row of tappable commands along the bottom of a shell, for running one without typing. Each shell has its own list.
_Avoid_: chips, tabs, shortcut bar (a shortcut is a single key)

## Motion

**Type-in**:
The once-per-load effect that types a section header and its frame's text in. Text that hasn't typed in yet is `data-fx="pending"`: still in the DOM, only made transparent. When it starts depends on how the visitor got there: scrolled to, once enough of the section shows; a jump, its target the moment its header shows (the sections it passes wait to be seen); focus moving into the section, at once.
_Avoid_: typewriter, reveal, animation

**Reduced motion**:
The visitor's OS asking for less motion. The site reduces, it doesn't remove: text still types in, carets blink, the egg plays and presses flash; what moves across the screen calms down (jumps are instant, no fades, no reveal sweep).
_Avoid_: no motion, animations off

## Egg

**Egg**:
The soft-boiled egg minigame in the hero (and inline in terminal mode, `./egg`).
_Avoid_: game, minigame (fine in prose, but the code says egg)

**Stage**:
A step of an egg round, 0–5: ready, heating, boiling (pull it out), ice bath, cracking, result. Stages 1–4 are a round in progress; 0 and 5 are at rest.

**Pot**:
The ASCII pot the egg cooks in. Clicking it only pans the view.

**Held**:
The egg frame after a tap on a touch screen: one finger on the pot turns the egg and the page doesn't scroll there (drags elsewhere still scroll). A tap outside the frame, the round ending or leaving the gui lets go. Separate from the _selection_ (the j/k stop).
_Avoid_: focused, grabbed, locked (the page lock is the shells')

**Rules card**:
The first-round briefing shown before the stove starts.
_Avoid_: tutorial, instructions
