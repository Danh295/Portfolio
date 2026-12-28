# Portfolio

Danny Hu's personal portfolio: a terminal-styled site with a gui and a shell mode, an egg-cooking minigame, and a rolling-egg 404. Next.js 16 (App Router) + React 19, JavaScript, CSS Modules, static-exported to GitHub Pages.

Live: https://danh295.github.io/Portfolio/

## Develop

```text
npm install
npm run dev           # local dev server
npm run lint          # eslint .
npm run format        # prettier --write .
npm run format:check  # prettier --check . (runs in CI)
npm test              # unit tests (node:test)
npm run build         # static export to out/
npm run sync          # refresh the build-time GitHub snapshot
npm run check:head    # after a build: canonical, robots and og tags in out/
npm run check:browser # after a build: drive out/ in headless Chrome (local only)
npm run check:repos   # GitHub repos vs the ones the projects link
```

Needs Node 22.13 or newer (CI uses the version in `.nvmrc`). Content lives in `src/data/` and `src/config/`; there is no CMS.

## Layout

```text
src/
  app/            # layout, global styles, fonts, project pages, the resume page, the 404,
                  # redirect stubs
  components/     # App.jsx (the single client root) and its parts: egg, frame, header,
                  # notfound, overlay, resume, shell, skills, work, experience
  config/         # site.js, ui.js
  data/           # projects, experience, home, egg content; resume.js copies the resume PDF
  lib/            # pure helpers: shell, vim, ascii renderers, egg physics and game
scripts/          # GitHub sync, project pictures, the head, repo and browser checks
test/             # node:test suites + the loader that resolves @/ imports
public/           # the resume PDF, project pictures, icons, the social card
```

`CLAUDE.md` has the full architecture and conventions.

## Deploying

Every push to `main` is checked (lint, format, tests, build, page heads) and deployed to GitHub Pages by `.github/workflows/pages.yml`, which also runs daily to refresh the build-time GitHub snapshot and can be started by hand (`gh workflow run pages.yml`).
