import { site } from "@/config/site";

const repoUrl = (name) => `${site.github.profile}/${name}`;

// Order matters: it sets the row numbers (01, 02…) and prev/next on the detail page.
export const projectCategories = ["professional", "hackathon", "personal"];

// Folder filter for the work section, in cycle order (`f` key).
export const projectFolders = ["all", ...projectCategories];

export const projects = [
  {
    slug: "ppeo-scan",
    title: "ppeo scan",
    category: "professional",
    org: "City of Waterloo",
    role: "software developer",
    location: "waterloo, on",
    context: "computer vision, applied OCR pipelines",
    timeline: "jan 2026 – apr 2026",
    year: "2026",
    purpose:
      "a local-only web app that digitizes handwritten parking tickets from scans or phone photos, at 92.3% per-field accuracy across 15 fields",
    bullets: [
      "designed a 10-stage OpenCV pipeline in a FastAPI service: it deskews each page with Hough lines, snaps the form's printed lines to named field zones (with a percentage fallback when the lines are faint), then crops and enhances every field for its ink, such as colour-channel extraction for the red issue stamp",
      "read the checkbox fields (by-law, infraction, how the notice was served) by contour analysis of how much ink fills each box, and left a field blank rather than guessing when nothing was checked",
      "ran PaddleOCR PP-OCRv5 on each crop and dropped low-confidence reads; plates get a second model, TrOCR-base-handwritten fine-tuned with PEFT/LoRA on real plate crops and merged with PaddleOCR's reading by character-level alignment to fix O/0, B/8 and I/1 mix-ups, with the adapter merged into the base weights at startup so inference adds no latency",
      "built the Next.js, React and TypeScript frontend: NextAuth login, in-browser camera capture on a phone, batch upload, a one-ticket-per-screen carousel with every field editable, and a 15-column CSV export formatted for Oracle SQL*Loader",
      "kept every ticket on the server (no cloud APIs, both services in Docker, security headers on every route, CI running lint, tests and build), and scored accuracy per field by exact match against a 39-page labeled ground truth",
    ],
    tags: [
      "Next.js",
      "React",
      "TypeScript",
      "FastAPI",
      "PaddleOCR",
      "OpenCV",
      "PyMuPDF",
      "Pillow",
      "HTML/CSS",
    ],
    links: [],
    // Private: a tool built for the city, so it gets the redacted placeholder (no image).
    media: [{ private: "an internal tool built for the city of waterloo, so no screenshots" }],
  },
  {
    slug: "weekly-updates-bot",
    title: "weekly updates bot",
    category: "professional",
    org: "UWBlueprint",
    role: "solo",
    context: "Slack bots, scheduled jobs, reliable delivery",
    timeline: "nov 2026 – present",
    year: "2026",
    purpose:
      "a Slack bot that collects a weekly update from every project team and function at UWBlueprint, then posts each one to its channel",
    bullets: [
      "built on Slack Bolt: every monday it DMs the leads of 24 teams and functions, one person fills in a short form, and the bot sends reminders and a monday recap",
      "saves every update to SQLite before sending it, and when a Slack call times out without a clear answer it asks an admin to check rather than risk posting twice",
      "a watchdog restarts the bot when its connection to Slack silently dies; it recovered from a real outage on nov 24 with no lost messages",
      "a home tab for members and admins: send prompts, preview a post privately and fix delivery problems",
      "742 tests; runs on Railway in Docker, with nightly backups and an outside uptime monitor",
    ],
    tags: [
      "Python",
      "Slack Bolt",
      "SQLite",
      "SQLAlchemy",
      "Alembic",
      "pytest",
      "Docker",
      "Railway",
    ],
    links: [],
    // The repo is private (uwblueprint/weekly-update-bot); the pictures are from a Slack
    // developer sandbox with a made-up roster.
    media: [
      {
        file: "post",
        alt: "a Slack message from the weekly updates bot for a made-up team, maple food bank, week of dec 7: last week, launched a volunteer shift sign-up page; this week, add reminder emails; asks, a designer to review the page",
        caption:
          "an update posted to the team channel: one person fills in the form and the bot posts it for everyone, with last week, this week and any asks (made-up team)",
      },
      {
        file: "form",
        alt: "the bot's project updates form in Slack for maple food bank, week of dec 7, with three text boxes: last week's wins (nov 30–dec 6), this week's goals (dec 7–13) and any asks or blockers (optional), and a post update button",
        caption: "the form behind it: three short questions, with the week's dates filled in",
      },
      {
        file: "dashboard",
        alt: "the bot's weekly dashboard in Slack for dec 7–13: projects, 1 of 2 received, maple food bank posted and riverside tutoring missing; functions, 0 of 2 received, engineering and design missing; last week had no round",
        caption:
          "the admin dashboard: which teams and functions have posted this week and which are still missing",
      },
    ],
  },
  {
    slug: "picklelarp-live",
    title: "picklelarp live",
    category: "hackathon",
    org: "LarpHacks",
    role: "team of 2 · pose tracking, swing detection and coaching",
    context: "computer vision, pose tracking, desktop app",
    timeline: "nov 1, 2026",
    year: "2026",
    purpose:
      "a webcam app that turns a rec pickleball player into a televised pro: swing a paddle at air and it tracks your arm, flies a ball off your hand, and puts you in a broadcast with a radar gun that inflates your speed",
    bullets: [
      "built the part that watches you: it follows your body through a webcam, smooths out the shaky readings, and walks you through a guided setup (step into frame, hold still, raise your paddle hand) before going live",
      "tested the swing detector against 200 random variants of each wrong move: up-and-down arm moves fired 76 times and outward sweeps 58, so i made a swing have to cross the body, and after that both fired 0 times while 200 of 200 real swings still counted",
      "added a ball that leaves your hand at the moment of contact and flies the way your arm moved, and a coach that gives a short tip after each swing (speed, elbow, swing path, contact angle) from simple rules on your pose",
      "made the screens explain themselves to strangers: step labels, a framing outline, a how-to-play card, and a nudge after 8 seconds without a swing",
    ],
    tags: ["JavaScript", "MediaPipe", "Electron", "Web Audio", "HTML/CSS"],
    links: [{ label: "GitHub", href: repoUrl("larphacks-picklelarp-live") }],
    media: [
      {
        file: "live",
        alt: "the live broadcast: a lime stick-figure skeleton in an empty room has just swung across its body, a pickleball flies off left with a trail, the speed boxes read 178 mph, the banner says you, world no. 1 (self-reported), 178 mph, world record, a coach tip says contact is very low, and a sponsor ticker runs along the bottom",
        caption:
          "live: a swing across the body counts, and the radar gun multiplies the real speed by 16.5 for the broadcast (a scripted skeleton stands in for a player here)",
      },
      {
        file: "setup",
        alt: "the guided setup: the skeleton holds a t-pose behind a big countdown ring showing 1, and the label reads step 3 of 4, hold still, measuring you",
        caption:
          "setup: it walks you through stepping into frame, a t-pose and holding still while it measures your shoulders, torso and arms, then you raise your paddle hand to go live",
      },
      {
        file: "replay",
        alt: "the swing replay panel: swing 2 of 2, needs work, 11 mph real, a small skeleton with its wrist path drawn in colour, tabs for backswing, forward swing, contact and follow-through, and the follow-through tip to finish across your body",
        caption:
          "swing replay: press r to step back through your last swings as a skeleton, split into backswing, forward swing, contact and follow-through, each with a tip",
      },
    ],
  },
  {
    slug: "opera-ai",
    title: "opera ai",
    category: "hackathon",
    org: "Hack Canada 2026 · 2x winner",
    role: "team of 4 · frontend, speech and the repair instructions generator",
    location: "SPUR Innovation Center",
    context: "frontend, multimodal AI, voice",
    timeline: "mar 6–8, 2026",
    year: "2026",
    purpose:
      "a multimodal repair assistant that helps users identify appliance problems from photos or video and produces clearer, more actionable repair instructions",
    bullets: [
      "built the web frontend: the landing page, a photo and video upload screen using Cloudinary's upload widget, and the layout of the dashboard for the diagnosis",
      "added speech input so you can describe the fault out loud (Chromium browsers only)",
      "wrote the instructions generator: it reads a product manual and writes IKEA-style repair steps, plus a voice function that reads each step aloud with ElevenLabs",
      "set up the first backend (initial server setup)",
      "the team won over $2k across 2 tracks",
    ],
    tags: [
      "Python",
      "FastAPI",
      "Gemini API",
      "Next.js",
      "React",
      "Cloudinary",
      "ElevenLabs",
      "HTML/CSS",
    ],
    links: [{ label: "GitHub", href: "https://github.com/smitsp11/HackCanada26" }],
    media: [
      {
        file: "step",
        alt: "the repair dashboard on step 5 of 10: a line drawing of a gloved hand unscrewing a furnace's igniter bracket, the instruction in large type, previous, next step and i'm stuck buttons, and a side panel naming the furnace model and a cracked igniter as the fault",
        caption:
          "the repair dashboard: one step at a time, with a drawing and the instruction. this is the app's built-in furnace demo",
      },
      {
        file: "upload",
        alt: "the upload screen: three mounted files, a photo of a furnace's model plate, a photo of its inside and a video, above a problem box saying the furnace clicks and the fan runs but there is no flame or heat, and an execute diagnostic button",
        caption:
          "the upload screen: two photos, a video and a description of what's wrong (the demo furnace again)",
      },
    ],
  },
  {
    slug: "puppetmaster",
    title: "puppetmaster",
    category: "hackathon",
    org: "DDC x Ignition Hacks · 2nd place overall",
    role: "team of 2 · built most of it",
    context: "real-time pose detection, browser animation tools",
    timeline: "apr 2026",
    year: "2026",
    purpose:
      "a browser-based animation studio that tracks your pose with a webcam and drives a 2D puppet in real time, so animations are performed rather than keyframed — won second place overall",
    bullets: [
      "built the recording flow around MediaPipe pose detection, including hands-free gesture controls to start, stop and cancel a take",
      "added an NLE-style timeline with clip trimming and append-recording, so takes can be edited after the fact",
      "built the layered asset system and an export that composites the layers into a standalone, shareable HTML player",
    ],
    tags: [
      "Next.js",
      "React",
      "TypeScript",
      "Tailwind CSS",
      "MediaPipe",
      "HTML5 Canvas",
      "HTML/CSS",
    ],
    links: [
      { label: "GitHub", href: repoUrl("PuppetMaster") },
      { label: "Devpost", href: "https://devpost.com/software/puppetmaster" },
    ],
    media: [
      {
        file: "record",
        alt: "recording in the puppetmaster editor: a green tracked skeleton over a drawn room in the mocap panel, a teal cartoon puppet on the stage in the same pose with a yellow star on its raised hand, a star layer bound to the right hand in the properties panel, and a timeline of 908 frames",
        caption:
          "recording: the puppet copies the tracked pose, with a star pinned to its hand as a separate layer (a scripted skeleton stands in for a person here)",
      },
      {
        file: "gesture",
        alt: "the hands-free start: the skeleton and puppet hold one hand straight up, and a box over the dimmed stage counts down with a red 2 and the line arm ok, get ready next",
        caption:
          "hands-free start: hold your right hand above your head for four seconds, get a short countdown, and it starts recording",
      },
      {
        file: "trim",
        alt: "trimming a take: the timeline's clip is tinted red up to a white trim handle near frame 721, and the frames after it are greyed out, with the puppet on the stage above",
        caption:
          "trimming a take: drag the handles on the timeline and let go to cut what's outside them",
      },
    ],
  },
  {
    slug: "anifriend",
    title: "anifriend",
    category: "hackathon",
    org: "Ctrl-Hack-Del 2.0 · winner",
    role: "team of 4 · project setup, Live2D avatar and mouth sync",
    location: "York University",
    context: "AI chat, animated characters, speech-synced mouth movement",
    timeline: "feb 14–22, 2026",
    year: "2026",
    purpose:
      "an interactive AI dating sim featuring Live2D characters, voice synthesis, and real-time lip sync for a playful conversational experience — winner of the Best Valentine's Day Hack",
    bullets: [
      "set up the project and got the Live2D character showing in the browser, then added a second, male character",
      "tied the character's mouth to the voice so its lips move with the spoken reply",
      "added friendly error messages for when the AI or voice services fail",
      "drew the diagram in the README that shows how a message becomes a spoken, lip-synced reply",
    ],
    tags: [
      "Next.js",
      "React",
      "TypeScript",
      "Tailwind CSS",
      "ElevenLabs",
      "PixiJS",
      "Live2D",
      "Framer Motion",
      "HTML/CSS",
    ],
    links: [
      { label: "GitHub", href: repoUrl("AniFriend") },
      { label: "Devpost", href: "https://devpost.com/software/mybbg" },
      { label: "live", href: "https://anifriend.vercel.app/" },
    ],
    media: [
      {
        file: "companions",
        alt: "anifriend's start screen, titled choose your companion, with cards for arisa, chitose, surprise me and about us",
        caption: "the companion picker",
      },
      {
        file: "pipeline",
        alt: "a flow diagram of how a message becomes a spoken, lip-synced reply: chat interface, gemini, elevenlabs, web audio, live2d and pixijs",
        caption: "how a message becomes a spoken, lip-synced reply",
      },
    ],
  },
  {
    slug: "foldaway",
    title: "foldaway",
    category: "personal",
    org: "personal project",
    role: "solo",
    context: "command-line tools, macOS, safe file handling",
    timeline: "nov 2026 – present",
    year: "2026",
    purpose:
      "a macOS command-line tool that tidies your Downloads folder once you're done with each file, shows you what it moved, and puts anything back",
    bullets: [
      "wrote it in C++20: rules in a small TOML file say which files go where, and a file moves only once it has sat idle for a while (24 hours by default, counted from when it was added, changed or last opened), so it never takes something you're still using",
      "made it careful with your files: it only renames, never deletes or overwrites (the kernel refuses a move onto a taken name, so a clash gets a counter instead), never copies across disks, and skips anything still downloading",
      "every run that moves files leaves a receipt in a SQLite database: undo puts a run's files back, why says which rule moved a file, and fix moves a misfiled one where it belongs and can remember that as a new rule",
      "saves each move as planned before making it, so if the program is killed mid-run, the next command works out what really happened and flags anything it can't explain for review instead of guessing",
      "wrote 419 GoogleTest tests, most of which run the real program in a throwaway home folder, some killing it at a chosen moment mid-move; CI builds with sanitizers on macOS, and a second job installs, tests and audits the Homebrew formula",
      "released v0.1.0 through my own Homebrew tap, which builds it from source and runs it every 30 minutes as a background service",
    ],
    tags: ["C++", "CMake", "SQLite", "CLI11", "toml++", "GoogleTest", "Homebrew", "macOS"],
    links: [{ label: "GitHub", href: repoUrl("foldaway") }],
    media: [
      {
        file: "plan",
        alt: "a terminal running foldaway run --dry-run on a downloads folder: four files listed with the folders they would move to, and two left alone, one with no matching rule and one still downloading",
        caption: "a dry run: where each file would go, and why the rest stay put",
      },
    ],
  },
  {
    slug: "herdr-bridge",
    title: "herdr bridge",
    category: "personal",
    org: "personal project",
    role: "solo",
    context: "developer tools, AI coding agents, background processes",
    timeline: "dec 2026 – present",
    year: "2026",
    purpose:
      "a plugin for Herdr, a tool for running AI coding agents, that lets you watch and answer the agents in your laptop's terminal from your phone",
    bullets: [
      "built it because Herdr runs as two separate services that can't see each other, one behind the terminal app and one behind the desktop and phone apps: agents started in the terminal never showed up in the other apps, so you had to pick one side and stay there",
      "the plugin gives each terminal agent a live copy in the desktop and phone apps that you can read and type into, so you can start in the terminal and carry on from your phone",
      "the phone shows whether each agent is working, stuck waiting for you, or done",
      "kept the real agents safe: closing a copy on the phone never stops the agent behind it, and the copy comes back the next time that agent needs you or finishes",
      "fixed agents being resized to the wrong screen size when nobody was watching; a phone still takes over while its app is open",
      "wrote 254 tests, 37 of which run against a real Herdr session; the plugin needs no extra Python packages",
    ],
    tags: ["Python", "Herdr", "Unix sockets", "unittest", "macOS", "Linux"],
    links: [{ label: "GitHub", href: repoUrl("herdr-bridge") }],
    mediaSideBySide: true,
    media: [
      {
        file: "laptop",
        alt: "a Claude Code agent in a laptop terminal, asked to add search by ingredient, now asking how a typed ingredient should match, with three choices: start of a word, anywhere in the text or exact name only",
        caption: "an agent in the laptop's terminal, stopped on a question (made-up project)",
      },
      {
        file: "phone",
        alt: "the same agent open in the Herdr phone app, with the same question and choices wrapped to the phone's width and a row of keys (esc, ctrl, alt, tab, enter) below",
        caption:
          "the same agent in the Herdr phone app, where you can read the question and answer it",
      },
    ],
  },
  {
    slug: "ai-room-editor",
    title: "ai room editor",
    category: "personal",
    org: "personal project",
    role: "solo",
    context: "interactive canvas editor, AI-assisted data entry",
    timeline: "aug 2026 – present",
    year: "2026",
    purpose:
      "a local room and furniture planner: draw or trace a floor plan, build a furniture library from real product specs, and lay everything out at scale with snapping, collision and clearance checks",
    bullets: [
      "built a 2D floor plan editor on a canvas, with wall, door and window tools, exact-dimension entry, pan and zoom, undo/redo, and keyboard shortcuts",
      "added a placement engine that snaps furniture to walls and other pieces, flags overlaps, and checks walkway clearance, with a properties panel for size, shape, colour and layers",
      "integrated Gemini so a product link, model number or photo becomes a furniture entry with real dimensions, and a photo of a floor plan can be traced into walls, with every result confirmed before it is saved",
    ],
    tags: [
      "React",
      "TypeScript",
      "Vite",
      "Konva",
      "Zustand",
      "Node.js",
      "Express.js",
      "Gemini API",
      "Vitest",
      "HTML/CSS",
    ],
    links: [{ label: "GitHub", href: repoUrl("AI-Room-Editor") }],
    media: [
      {
        file: "planner",
        alt: "the planner: a 20 by 14 foot living room with a sofa, armchair, rug, coffee table and two pieces along the right wall; a tv console under the top window overlaps the door's swing arc and is hatched in red, and the status bar reads 1 blocking a door",
        caption:
          "the planner: a living room laid out with the starter furniture. the tv console sits in the door's swing, so it's marked red and counted in the status bar",
      },
      {
        file: "trace",
        alt: "the trace a floor plan dialog over an empty project: a drawn L-shaped studio plan, 8 corners found, 3 doors and windows, high confidence, the four dimension labels it read, a scale of 9.14 mm per pixel, and a warning to drag each corner onto the image before trusting any dimension",
        caption:
          "tracing a floor plan: the AI reads the dimension labels, finds the doors and windows and works out a scale, then says to drag each corner into place (plan drawn for this picture)",
      },
    ],
  },
  {
    slug: "crapos",
    title: "crapos",
    category: "personal",
    org: "personal project",
    role: "solo",
    context: "operating systems, x86 assembly, emulator testing",
    timeline: "started jun 2024, rebuilt nov 2026",
    year: "2026",
    purpose:
      "a tiny operating system written in assembly: it boots from a floppy image, loads the rest of itself from disk, and drops you into a shell that talks back",
    bullets: [
      "wrote the 512-byte boot sector, the first piece of the system the computer loads: it remembers which drive it booted from and loads the rest of the system from disk, making up to 3 attempts when a read fails",
      "built a small shell on top: it reads what you type (backspace works), looks the command up in a table, and runs help, reboot, clear or crap (which uses the system clock to pick one of its unhelpful lines)",
      "wrote tests that boot it in an emulator with no window, type into the shell and read the screen back: it must boot on three emulated machine types and from a hard disk as well as a floppy, and every command and the typing rules have their own test; i broke the OS on purpose six ways to check the tests fail when something is wrong",
    ],
    tags: ["x86 Assembly", "NASM", "QEMU", "Python", "Make"],
    links: [{ label: "GitHub", href: repoUrl("CrapOS") }],
    media: [
      {
        file: "boot",
        alt: "a terminal showing crapos booting, then the help command, the crap command and an unknown command",
        caption: "crapos booting, then help, crap and an unknown command",
      },
    ],
  },
  {
    slug: "portfolio",
    title: "portfolio",
    category: "personal",
    org: "personal project",
    role: "solo",
    context: "UI/UX design, frontend development, responsive web",
    timeline: "aug 2025 – present",
    year: "2025",
    purpose:
      "my portfolio, written as a terminal. click through it like a normal site, or switch to a shell with ls, cd and vim; there's an egg-cooking game in the hero",
    bullets: [
      "built the whole site myself as one app with two faces, a normal site you click through and a terminal you type into, both showing the same content",
      "sent every key press through one place, so shortcuts like j and k to move or numbers to jump never fight each other, and tested that order",
      "measured the site and fixed what showed up: the page barely jumps while it loads (layout shift under 0.01), the home page downloads about 250 KB of code, and the hero animation draws half as often when nothing is happening (measured in october 2026)",
      "publishes itself to GitHub Pages every day after automatic checks pass, and collects my repos' stars and last-push dates while it builds, so visitors never wait on GitHub",
    ],
    tags: ["Next.js", "React", "JavaScript", "CSS Modules", "GitHub Pages", "HTML/CSS"],
    links: [
      { label: "GitHub", href: repoUrl("Portfolio") },
      { label: "live", href: `${site.url}/` },
    ],
  },
  {
    slug: "baseline",
    title: "baseline",
    category: "hackathon",
    org: "Hack the Valley 2026",
    role: "team of 4 · idea, spec, task breakdown and the speech backend",
    location: "University of Toronto Scarborough",
    context: "speech analysis, healthcare AI, backend services",
    timeline: "oct 16–18, 2026",
    year: "2026",
    purpose:
      "a speech check for long-term care. a care aide asks a resident to count to 20 (about ten seconds), and baseline compares how they spoke with that same resident's own history, so a nurse can hear about a change before it shows up as confusion",
    bullets: [
      "came up with the idea after reading that in one study of residents with dementia, nurses recognised about 13% of delirium cases, researched the care setting, and wrote the proposal around PointClickCare's Catch It Early challenge",
      "wrote the spec and a log of why we chose each approach, split the plan into 35 tasks so four people could build at the same time, and left notes on later tasks telling teammates which backend rules their screens had to follow",
      "built the core of the backend: the code that turns a ten-second recording into measurements of speech speed, pauses and pitch, rejects recordings too poor to trust, and compares each check with that resident's own history",
      "built the database changes, the upload endpoint, and the part that lets a resident's record explain a change, such as new dentures, or raise a flag, such as a new high-risk medication, so the system can tell when a shift already has a reason",
      "wrote tests that run the speech pipeline on recorded sample clips, and a tool that times a check from upload to result, because the goal was an answer in under five seconds",
      "polished the demo overnight: walked through it start to finish, fixed what broke, and replaced the scattered fictional-data labels with one clear disclosure",
    ],
    tags: [
      "Python",
      "FastAPI",
      "JavaScript",
      "PostgreSQL",
      "TimescaleDB",
      "faster-whisper",
      "Docker",
    ],
    links: [{ label: "GitHub", href: "https://github.com/ruandee/baseline" }],
    media: [
      {
        file: "overview",
        alt: "baseline's unit overview with fictional residents: counts for needs review, on watch and context available, then a needs a closer look list with Mrs. K marked escalate, Mrs. L watch and Mr. T explained",
        caption:
          "the unit overview (fictional residents): a change in someone's speech puts them at the top, and a change with a recorded reason shows as explained",
      },
      {
        file: "charts",
        alt: "Mrs. K's page: an escalate assessment on day 4 of 7, then charts of her last 30 days of speech rate, pause ratio, mean pause and pitch, each with a green band for her usual range and a dashed line where the change began",
        caption: "one resident's last 30 days: speed, pauses and pitch against her own usual range",
      },
      {
        file: "voice-check",
        alt: "the voice checks page: three steps (choose a person, review permission and setup, record and review), a search and a picker for the person, and notes on what happens in a check and how to keep it comfortable",
        caption: "setting up a voice check",
      },
    ],
  },
  {
    slug: "recall",
    title: "recall",
    category: "hackathon",
    org: "GenAI Genesis 2026",
    role: "team of 3 · early backend prototype and the document importing tool",
    location: "University of Toronto",
    context: "MCP integration, AI memory systems, Electron app",
    timeline: "mar 13–15, 2026",
    year: "2026",
    purpose:
      "a desktop AI memory system that captures digital context across screen activity and connected sources, then exposes searchable memory through MCP",
    bullets: [
      "built an early prototype of the memory backend before the team's final version: a Python server that stores memories for search, an MCP server that lets AI agents read them, screen capture that reads the text on screen with OCR, and a first Electron app on top",
      "built the tool that lets an agent import documentation into recall's memory: give it a web page, a PDF or a GitHub markdown file, and it fetches the text, splits it up and stores it for search",
      "added a built-in list of about 30 popular packages mapped to their docs, so an agent can read a project's dependencies and load the right docs on its own",
      "wrote the demo video script",
    ],
    tags: [
      "Electron",
      "React",
      "TypeScript",
      "Tailwind CSS",
      "Python",
      "FastAPI",
      "ChromaDB",
      "MCP Server",
      "HTML/CSS",
    ],
    links: [
      { label: "GitHub", href: "https://github.com/madebyshaurya/Recall" },
      { label: "Devpost", href: "https://devpost.com/software/recall-g09kuw" },
      { label: "demo", href: "https://www.youtube.com/watch?v=vYzAWQ6Swgs" },
    ],
    media: [
      {
        file: "memories",
        alt: "the memories list: a search box for your unified memory, filters for all, screen, slack, notion and ai agents, 11 memories, and rows of captured text from vs code, a github pull request, slack channels, an ai chat about token refresh and two notion docs, two of them expanded",
        caption:
          "the team's final app: everything recall captured from the screen, slack, notion and ai agent chats in one list you can search by meaning. the memories here are demo data",
      },
      {
        file: "dashboard",
        alt: "the dashboard: counts of 11 total, 3 screen, 3 slack, 2 notion and 3 agents, a dot cloud labelled vector space, a ring chart of memories by source, and a capture activity chart per hour by source from march 10 to 15",
        caption:
          "the dashboard: memory counts by source and capture activity per hour, with 11 demo memories",
      },
    ],
  },
  {
    slug: "sunlife-campus",
    title: "sun life campus",
    category: "hackathon",
    org: "GeeseHacks 2025",
    role: "team of 3 · home page, challenge cards and shop",
    location: "waterloo, on",
    context: "student finance app, frontend, rewards",
    timeline: "jan 25–26, 2025",
    year: "2025",
    purpose:
      "a gamified student finance app that helps users track insurance-related finances, create AI-guided savings challenges, and earn rewards for healthy financial habits",
    bullets: [
      "built the home page: an insurance coverage card and a carousel of savings challenge cards with edit and delete buttons",
      "built a prototype shop front where you spend points, plus the navbar and profile link",
      "added the links on the learning page's education-centre buttons, and the favicon and page styling",
    ],
    tags: ["Next.js", "React", "TypeScript", "Tailwind CSS", "MongoDB", "HTML/CSS"],
    links: [{ label: "GitHub", href: repoUrl("SunLifeCampus") }],
    media: [
      {
        file: "shop",
        alt: "the rewards shop: four perks with photos and point prices, campus merch for 300, 15% off textbook purchases for 200, $35 cash back for 400 and free coffee at the campus cafe for 150, each with a buy button",
        caption: "the rewards shop: perks cost points, and buying one takes them off your balance",
      },
      {
        file: "home",
        alt: "the home page: cards for available coverage, ranking, a 12-day streak and 1000 points, a cash back towards tuition progress bar, then three illustrated savings challenge cards, two with an edit button and one completed with a delete button",
        caption:
          "the home page: coverage, points and a tuition cash-back bar up top, savings challenges below with edit and delete buttons (challenge pictures redrawn, since the AI ones expired)",
      },
    ],
  },
  {
    slug: "operaid",
    title: "operaid",
    category: "hackathon",
    org: "TechTO Hackathon 2025",
    role: "team of 4 · speech-to-text, voice recording and the frontend",
    context: "voice AI, medical record retrieval, clinical file viewer",
    timeline: "sep 27–29, 2025",
    year: "2025",
    purpose:
      "a surgical AI assistant prototype that transcribes spoken medical queries, retrieves relevant patient records and scans, and presents them through a structured file-viewing interface",
    bullets: [
      "set up the project and wrote the speech-to-text script that uses ElevenLabs",
      "built the browser side that records your voice and plays it back",
      "built the frontend and connected it to Supabase to show patient records and scans",
    ],
    tags: [
      "Next.js",
      "React",
      "JavaScript",
      "Tailwind CSS",
      "Python",
      "ElevenLabs",
      "Supabase",
      "HTML/CSS",
    ],
    links: [
      { label: "GitHub", href: repoUrl("OperAid") },
      { label: "live", href: "https://generous-cogwheel-353742.framer.app/" },
    ],
    media: [
      {
        file: "landing",
        alt: "operaid's landing page: the name, the line helps doctors become efficient, globally, and a mock-up of the app showing an MRI scan beside a sample patient record",
        caption: "the landing page, with a mock-up of the file viewer",
      },
    ],
  },
  {
    slug: "moneybird",
    title: "moneybird",
    category: "hackathon",
    org: "UofTHacks 13",
    role: "team of 4 · frontend, sign-in and chat history",
    location: "University of Toronto",
    context: "AI chat product, frontend, sign-in and chat history",
    timeline: "jan 16–18, 2026",
    year: "2026",
    purpose:
      "an AI-supported financial wellness companion that helps users process money stress, receive empathetic support, and break financial problems into practical next steps",
    bullets: [
      "built most of the frontend: the chat screen, the financial dashboard, and the action-plan cards that turn advice into next steps",
      "added sign-in and a financial profile form",
      "connected the chat to the database: each conversation gets a session id and its history is saved to Supabase",
      "added the research agent that searches the web for financial information with Tavily, and made the agents reply in formatted text",
    ],
    tags: ["Next.js", "React", "TypeScript", "Tailwind CSS", "Supabase", "Tavily", "HTML/CSS"],
    links: [
      { label: "GitHub", href: repoUrl("MoneyBird") },
      { label: "Devpost", href: "https://devpost.com/software/mind-money" },
    ],
    media: [
      {
        file: "chat",
        alt: "moneybird's chat: someone says they're stressed about money, the reply is kind and asks for their income, debt and expenses, then answers their numbers with first steps and starts a financial action plan",
        caption: "the chat: it asks how you're doing before it asks for numbers",
      },
      {
        file: "plan",
        alt: "the financial action plan card from the chat: two quick wins and three core actions tagged easy, medium and hard with a time frame, a button to open the full financial dashboard and a note that the data is saved to it",
        caption: "the action plan the chat writes, saved to the dashboard",
      },
      {
        file: "profile",
        alt: "the financial profile form in the financial command center: monthly net income, employment status, rent, groceries and utilities, total savings and total debt, with a save button",
        caption: "the financial profile",
      },
    ],
  },
];
