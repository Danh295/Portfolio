"use client";

import { useEffect, useRef } from "react";
import Hint from "@/components/Hint";
import { pstr } from "@/lib/shell/fs";
import { commandRow } from "@/lib/shell/spec";
import styles from "./CommandRow.module.css";

/**
 * The command row along the bottom of a shell: a button types its command into the prompt and
 * runs it. `pressed` is the label of the one typing itself out; `children` go after the buttons.
 */
export default function CommandRow({ variant, cwd, pressed, keysOn = true, onCommand, children }) {
  const rowRef = useRef(null);
  const at = pstr(cwd);
  // The row scrolls sideways when it doesn't fit; fade the edge that has more, so that shows
  // (the CSS reads --fade-l / --fade-r). A new folder starts it over: `cd ..` comes first
  // (once it shows, if a phone's keyboard hides it: a hidden box can't be scrolled).
  useEffect(() => {
    const row = rowRef.current;
    let fresh = true;
    const update = () => {
      if (fresh && row.clientWidth) {
        row.scrollLeft = 0;
        fresh = false;
      }
      const max = row.scrollWidth - row.clientWidth;
      row.style.setProperty("--fade-l", row.scrollLeft > 2 ? "28px" : "0px");
      row.style.setProperty("--fade-r", row.scrollLeft < max - 2 ? "28px" : "0px");
    };
    update();
    row.addEventListener("scroll", update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(row);
    return () => {
      row.removeEventListener("scroll", update);
      ro.disconnect();
    };
  }, [at]);
  return (
    <div ref={rowRef} data-command-row className={styles.row}>
      {commandRow(variant, cwd).map((c) => (
        <button
          key={c.label}
          type="button"
          onClick={() => onCommand(c)}
          data-tip={
            "run: " + c.cmd + (keysOn && c.digit != null ? " (or press " + c.digit + ")" : "")
          }
          aria-pressed={pressed === c.label}
          className={pressed === c.label ? `${styles.command} ${styles.on}` : styles.command}
        >
          {c.digit != null && <Hint className={styles.mid}>{c.digit}:</Hint>}
          {c.label}
        </button>
      ))}
      {children}
    </div>
  );
}
