"use client";

import { useIsTouch } from "@/lib/egg/screen";
import { pstr } from "@/lib/shell/fs";
import { useVisualViewportFrame } from "@/lib/useVisualViewportFrame";
import CommandRow from "./CommandRow";
import ShellPane from "./ShellPane";
import { KeyLabel } from "@/components/Hint";
import styles from "./MiniShell.module.css";

/**
 * The embedded shell panel opened with ` in gui mode. Its command row is for touch screens only.
 */
export default function MiniShell({
  session,
  panelRef,
  inputRef,
  onRun,
  onInput,
  onKey,
  pressed,
  onCommand,
  onClose,
  inert,
}) {
  const touch = useIsTouch();
  // A phone's keyboard shrinks the visible area and iOS pans the page: the panel follows it.
  useVisualViewportFrame(panelRef, { lock: "keyboard" });
  return (
    <div
      ref={panelRef}
      className={styles.panel}
      role="dialog"
      aria-label="embedded shell"
      inert={inert}
      tabIndex={-1}
    >
      <div className={styles.head}>
        <span>┤ danny@portfolio: {pstr(session.cwd)} ├</span>
        <button type="button" onClick={onClose} data-key="Escape" className={styles.close}>
          <KeyLabel className={styles.dim}>[esc]</KeyLabel> close
        </button>
      </div>
      <ShellPane
        variant="embed"
        session={session}
        inputRef={inputRef}
        onRun={onRun}
        onInput={onInput}
        onKey={onKey}
      />
      {touch && (
        <CommandRow variant="embed" cwd={session.cwd} pressed={pressed} onCommand={onCommand} />
      )}
    </div>
  );
}
