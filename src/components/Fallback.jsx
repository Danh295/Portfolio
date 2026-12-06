"use client";

import { useEffect, useRef } from "react";
import { focusQuiet, lostKeyboardFocus } from "@/lib/nav";
import styles from "./Fallback.module.css";

/**
 * What shows where a part of the page failed to render (see Isolate): one line saying so, and
 * an `action` ({ label, onClick }) that puts the part away, when there is one.
 * `onRetry` (given by Isolate) adds a "try again" that renders the part afresh.
 * `floating` pins it above the bottom bar (the shell panel floats over the page).
 * When the failed part took focus with it (focus is left on the page) in keyboard mode
 * (`html.kbd`), or after a try again pressed without a pointer (`refocus`, from Isolate), the
 * notice's first button takes it, so a keyboard or screen reader user keeps their place; focus
 * elsewhere, and a mouse or touch user's page, are left alone.
 */
export default function Fallback({ what, action, onRetry, refocus = false, floating = false }) {
  const box = useRef(null);
  useEffect(() => {
    if (lostKeyboardFocus(refocus)) focusQuiet(box.current?.querySelector("button"));
  }, [refocus]);
  return (
    <div ref={box} role="alert" className={floating ? styles.floating : styles.box}>
      <span>{what} hit an error and was put away.</span>
      {onRetry && (
        <button type="button" className={styles.action} onClick={onRetry}>
          try again
        </button>
      )}
      {action && (
        <button type="button" className={styles.action} onClick={action.onClick}>
          {action.label}
        </button>
      )}
    </div>
  );
}
