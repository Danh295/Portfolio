"use client";

import { useRef } from "react";
import { BANNER } from "@/lib/ascii/banner";
import Hint, { KeyLabel } from "@/components/Hint";
import { pstr } from "@/lib/shell/fs";
import { useVisualViewportFrame } from "@/lib/useVisualViewportFrame";
import CommandRow from "./CommandRow";
import ShellPane from "./ShellPane";
import Vim from "./Vim";
import styles from "./Terminal.module.css";

/** Full-screen terminal mode. */
export default function Terminal({
  session,
  bodyRef,
  inputRef,
  vim,
  vimRef,
  spark,
  eggHandlers,
  eggPreRef,
  eggFxRef,
  eggStatusRef,
  eggFrameRef,
  eggTouch,
  running,
  keysOn = true,
  pressed,
  onCommand,
  onRun,
  onInput,
  onKey,
  onExit,
}) {
  const frameRef = useRef(null);
  useVisualViewportFrame(frameRef);
  return (
    <div ref={frameRef} className={styles.term}>
      <div className={styles.head}>
        <span className={styles.mid}>danny@portfolio: {pstr(session.cwd)} — zsh</span>
        <button type="button" onClick={onExit} data-tip="exit or ctrl-d" className={styles.exit}>
          <span className={styles.dim}>[exit]</span> back to gui
        </button>
      </div>

      {vim ? (
        <Vim vim={vim} boxRef={vimRef} />
      ) : (
        <ShellPane
          variant="term"
          session={session}
          inputRef={inputRef}
          bodyRef={bodyRef}
          promptHidden={running}
          onRun={onRun}
          onInput={onInput}
          onKey={onKey}
          eggHandlers={eggHandlers}
          eggPreRef={eggPreRef}
          eggFxRef={eggFxRef}
          eggStatusRef={eggStatusRef}
          eggFrameRef={eggFrameRef}
          eggTouch={eggTouch}
        >
          <pre className={styles.banner} role="img" aria-label="danny hu">
            {BANNER}
          </pre>
          <div className={styles.mid}>
            zsh 5.9 · danny@portfolio · type <span className={styles.fg}>help</span> for commands
          </div>
          <div className={`${styles.mid} ${styles.intro}`}>
            <KeyLabel>
              [tab] completes · [↑↓] history · <Hint>[0–9] shortcuts · </Hint>
            </KeyLabel>
            <span className={styles.fg}>exit</span> or <span className={styles.fg}>ctrl-d</span>{" "}
            leaves
          </div>
        </ShellPane>
      )}

      <CommandRow
        variant="term"
        cwd={session.cwd}
        pressed={pressed}
        keysOn={keysOn}
        onCommand={onCommand}
      >
        {spark && (
          <span data-tip={spark.tip} className={styles.spark}>
            <span className={`${styles.mid} ${styles.sparkLabel}`}>git log · 12w</span>
            <span className={styles.bars}>{spark.bars}</span>
          </span>
        )}
      </CommandRow>
    </div>
  );
}
