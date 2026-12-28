"use client";

import { useEffect, useRef, useState } from "react";
import { site } from "@/config/site";
import { BARS_MEASURED, readBars } from "@/lib/bars";
import grids from "@/data/media-grids.json";
import { mediaItems, seenShare } from "@/lib/media";
import { gridRows, revealOrder, revealCount, scrambleFrame, seedFrom } from "@/lib/ascii/image";
import { useReducedMotion } from "@/lib/useReducedMotion";
import styles from "./ProjectMedia.module.css";

// The smallest font (px) a cover cell is drawn at: a narrow screen gets fewer, still readable
// columns instead of a texture of specks.
const MIN_FONT = 7;
// A still uncovers once `seenShare` of it shows between the sticky bars, give or take a hair (a
// report on the line can round under it). The observer also reports just below, so that a still
// scrolled back out stops counting as seen. (Both inferred from how thresholds report.)
const SEEN_SLACK = 0.001,
  SEEN_BELOW = 0.01;
// A reveal takes REVEAL_MS in 6 steps (3 under reduced motion): stepped, nothing glides.
const REVEAL_MS = 600;
// The private placeholder scrambles for about 500ms in 5 steps, then locks.
const SCRAMBLE_STEPS = 5,
  SCRAMBLE_MS = 500;
const PLACEHOLDER_W = 36,
  PLACEHOLDER_H = 9,
  PLACEHOLDER_SEED = 5; // the junk is the same every time it plays
// What a still's picture will be drawn at (the browser picks 800 or 1600 wide from it): the
// lead is the full column, a row's two stills are about half of it. A side by side pair uses the
// lead's: its wide picture takes most of the column, and half would fetch too small a file.
const LEAD_SIZES = "(min-width: 980px) 940px, 100vw",
  ROW_SIZES = "(min-width: 980px) 460px, (min-width: 760px) 45vw, 100vw";

/**
 * A still, covered by its own ASCII until it is scrolled into view: then the cover's cells go
 * away, blank ones first and the densest ink last, and the picture shows and stays. The cover
 * is a canvas over the <picture> (one node however many cells); without script (or with
 * `scripting: none`) there is no cover and the picture just shows.
 */
function Still({ item, sizes }) {
  const reduced = useReducedMotion();
  const boxRef = useRef(null);
  const coverRef = useRef(null);
  const fracRef = useRef(0); // how much of the cover is uncovered (0..1)
  const paintRef = useRef(null);
  const cellsRef = useRef({ n: 1, blank: 0 });
  const orderRef = useRef(null);
  const timerRef = useRef(0);
  const startedRef = useRef(false); // one reveal per still
  const [phase, setPhase] = useState("idle"); // idle → revealing → done
  // The grid's parts, not the object: a render that rebuilds the object must not redraw the
  // cover (and the effect's cleanup must never stop a reveal in progress).
  const { cols: gridCols, rows: gridRowsN, cells } = item.grid;

  // A reveal in progress stops only when the still goes away.
  useEffect(() => () => clearInterval(timerRef.current), []);

  // Draw the cover, and again when its box or the theme changes (the uncovered share is kept).
  useEffect(() => {
    const el = coverRef.current;
    if (!el) return;
    const grid = { cols: gridCols, rows: gridRowsN, cells };
    const seed = seedFrom(item.key);
    const paint = () => {
      const W = el.clientWidth,
        H = el.clientHeight;
      if (!W || !H) return;
      const dpr = window.devicePixelRatio || 1;
      el.width = Math.round(W * dpr);
      el.height = Math.round(H * dpr);
      const ctx = el.getContext("2d");
      ctx.scale(dpr, dpr);
      const cols = Math.min(grid.cols, Math.floor(W / (0.6 * MIN_FONT))),
        rows = gridRows(grid, cols),
        cw = W / cols,
        ch = H / rows.length;
      const cs = getComputedStyle(el);
      ctx.fillStyle = cs.getPropertyValue("--bg").trim() || "#121211";
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = cs.getPropertyValue("--fg").trim() || "#eceae5";
      ctx.font = `${cw / 0.6}px ${cs.fontFamily}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      for (let r = 0; r < rows.length; r++)
        for (let c = 0; c < cols; c++) {
          const g = rows[r][c];
          if (g !== " ") ctx.fillText(g, c * cw + cw / 2, r * ch + ch / 2);
        }
      const text = rows.join(""),
        n = text.length;
      cellsRef.current = { n, blank: n - text.replaceAll(" ", "").length };
      // The order is kept while the cell count is the same (a resize repaints many times).
      if (orderRef.current?.n !== n) orderRef.current = { n, order: revealOrder(text, seed) };
      const gone = Math.round(fracRef.current * n),
        order = orderRef.current.order;
      // Cleared in device pixels, edge to edge: an overlap would shave the ink next to a blank.
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      const x = (c) => Math.round((c * el.width) / cols),
        y = (r) => Math.round((r * el.height) / rows.length);
      for (let k = 0; k < gone; k++) {
        const c = order[k] % cols,
          r = Math.floor(order[k] / cols);
        ctx.clearRect(x(c), y(r), x(c + 1) - x(c), y(r + 1) - y(r));
      }
    };
    paintRef.current = paint;
    paint();
    const ro = new ResizeObserver(paint);
    ro.observe(el);
    const mo = new MutationObserver(paint);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    document.fonts?.ready.then(paint);
    return () => {
      ro.disconnect();
      mo.disconnect();
    };
  }, [gridCols, gridRowsN, cells, item.key]);

  // Uncover it once enough of it is on screen and its picture has decoded, both at once: a
  // slow or failed download keeps the drawing up, and nothing plays where nobody can see it.
  useEffect(() => {
    const el = boxRef.current;
    if (!el || startedRef.current) return;
    const img = el.querySelector("img");
    let io,
      seen = false,
      cancelled = false;
    // Stop watching, once the reveal has started or the still goes.
    const stop = () => {
      io.disconnect();
      img.removeEventListener("load", tryStart);
      window.removeEventListener(BARS_MEASURED, observe);
      window.removeEventListener("resize", observe);
    };
    const start = () => {
      if (cancelled || !seen || startedRef.current) return;
      stop();
      startedRef.current = true;
      setPhase("revealing");
      const steps = reduced ? 3 : 6,
        every = REVEAL_MS / steps;
      let k = 0;
      timerRef.current = setInterval(() => {
        k++;
        const { n, blank } = cellsRef.current;
        fracRef.current = revealCount(k * every, { ms: REVEAL_MS, steps, blank }, n) / n;
        paintRef.current?.();
        if (k >= steps) {
          clearInterval(timerRef.current);
          setPhase("done");
        }
      }, every);
    };
    // A decode that fails leaves the drawing up; the next load or threshold report asks
    // again (inferred: only a failed download is checked).
    const tryStart = () => {
      if (seen) img.decode().then(start, () => {});
    };
    // (Re)built when the bars are measured (what they cover isn't on screen) or the window is
    // resized (the share depends on the room between them).
    const observe = () => {
      io?.disconnect();
      const { navH, barH } = readBars();
      const share = seenShare(el.clientHeight, window.innerHeight - navH - barH);
      io = new IntersectionObserver(
        (entries) => {
          // The ratio, not isIntersecting: a first report can say "intersecting" for a sliver.
          seen = entries.at(-1).intersectionRatio >= share - SEEN_SLACK;
          tryStart();
        },
        { rootMargin: `-${navH}px 0px -${barH}px 0px`, threshold: [share - SEEN_BELOW, share] },
      );
      io.observe(el);
    };
    observe();
    img.addEventListener("load", tryStart);
    window.addEventListener(BARS_MEASURED, observe);
    window.addEventListener("resize", observe);
    return () => {
      cancelled = true;
      stop();
    };
  }, [reduced]);

  return (
    <div ref={boxRef} className={styles.still} data-phase={phase}>
      <picture>
        {item.sources.map((s) => (
          <source key={s.type} type={s.type} srcSet={s.srcSet} sizes={sizes} />
        ))}
        <img
          src={item.src}
          alt={item.alt}
          width={item.w}
          height={item.h}
          loading="lazy"
          decoding="async"
        />
      </picture>
      <canvas ref={coverRef} className={styles.cover} aria-hidden="true" />
    </div>
  );
}

/**
 * A project that can't show anything: a block of junk that scrambles for about half a second
 * (when it scrolls into view) and locks on the access-denied line. Not an image, so nothing
 * to uncover. Static (locked) without script and under reduced motion.
 */
function Private() {
  const reduced = useReducedMotion();
  const boxRef = useRef(null);
  const [step, setStep] = useState(SCRAMBLE_STEPS);

  useEffect(() => {
    const el = boxRef.current;
    if (!el || reduced || !("IntersectionObserver" in window)) return;
    let timer = 0;
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      io.disconnect();
      let k = 0;
      setStep(0);
      timer = setInterval(() => {
        k++;
        setStep(k);
        if (k >= SCRAMBLE_STEPS) clearInterval(timer);
      }, SCRAMBLE_MS / SCRAMBLE_STEPS);
    });
    io.observe(el);
    return () => {
      io.disconnect();
      clearInterval(timer);
    };
  }, [reduced]);

  // Reduced motion shows the locked frame whatever step the scramble had reached (turning it on
  // mid-scramble cancels the timer, which would leave a junk frame up).
  const shown = reduced ? SCRAMBLE_STEPS : step;
  return (
    <div ref={boxRef} className={styles.private} role="img" aria-label="access denied: proprietary">
      <pre aria-hidden="true">
        {scrambleFrame(shown, SCRAMBLE_STEPS, PLACEHOLDER_W, PLACEHOLDER_H, PLACEHOLDER_SEED)}
      </pre>
    </div>
  );
}

/**
 * The media after a project's bullets: one lead at full width, any others in a row; or, with
 * `mediaSideBySide`, its two pictures in one row at the same height (one column on a phone).
 */
export default function ProjectMedia({ project }) {
  const items = mediaItems(project, grids, site.basePath);
  if (!items.length) return null;
  const [lead, ...rest] = items;
  const fig = (item, sizes) => (
    <figure key={item.key ?? "private"} className={styles.fig}>
      {item.kind === "private" ? <Private /> : <Still item={item} sizes={sizes} />}
      <figcaption className={styles.cap}>{item.caption}</figcaption>
    </figure>
  );
  if (project.mediaSideBySide) {
    // Column widths in the ratio of the pictures' shapes make their heights equal.
    const cols = items.map((i) => `minmax(0, ${i.w / i.h}fr)`).join(" ");
    return (
      <section className={styles.media} aria-label="media">
        <div className={styles.row} style={{ "--cols": cols }}>
          {items.map((item) => fig(item, LEAD_SIZES))}
        </div>
      </section>
    );
  }
  return (
    <section className={styles.media} aria-label="media">
      {fig(lead, LEAD_SIZES)}
      {rest.length > 0 && (
        <div className={styles.row} data-n={rest.length}>
          {rest.map((item) => fig(item, ROW_SIZES))}
        </div>
      )}
    </section>
  );
}
