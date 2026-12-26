"use client";

import { useEffect, useRef } from "react";
import { isTouch } from "@/lib/egg/screen";

/**
 * Keep a shell's output pinned to its bottom (the latest prompt):
 * - on first render, and when the content or pane resizes, unless the user scrolled up;
 * - always when `output` changes (a command ran), like a real terminal, unless `start` names
 *   the line to read from (its `data-line`): then that line goes to the top of the pane;
 * - always when the prompt's text (`input`) changes, typed or not (history, a command row
 *   button), even after scrolling up to read: it is the prompt asking to be seen;
 * - when the prompt takes focus (a phone's keyboard opening shrinks the pane, which would
 *   otherwise leave the prompt behind it). With a `start` on a mouse screen the place is kept:
 *   a click on the text, or reopening the shell, focuses the prompt too.
 * `bodyRef` is the scroll container, `contentRef` wraps everything inside it.
 */
export function useStickToBottom(bodyRef, contentRef, { input, output, start = -1 }) {
  const pinned = useRef(true),
    startRef = useRef(start);

  useEffect(() => {
    const body = bodyRef.current,
      content = contentRef.current;
    if (!body || !content) return;
    pinned.current = true;
    const onScroll = () => {
      pinned.current = body.scrollHeight - body.scrollTop - body.clientHeight < 32;
    };
    const stick = () => {
      if (pinned.current) body.scrollTop = body.scrollHeight;
    };
    const onFocus = (e) => {
      if (e.target.tagName !== "INPUT") return; // a link or button in the output
      if (startRef.current >= 0 && !isTouch()) return;
      pinned.current = true;
      stick();
    };
    body.addEventListener("focusin", onFocus);
    const ro = new ResizeObserver(stick);
    ro.observe(body);
    ro.observe(content);
    body.addEventListener("scroll", onScroll, { passive: true });
    stick();
    return () => {
      ro.disconnect();
      body.removeEventListener("scroll", onScroll);
      body.removeEventListener("focusin", onFocus);
    };
  }, [bodyRef, contentRef]);

  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    pinned.current = true;
    body.scrollTop = body.scrollHeight;
  }, [bodyRef, input]);

  // After the one above: a command that ran also emptied the prompt, and its output decides.
  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    startRef.current = start;
    const line = start < 0 ? null : body.querySelector(`[data-line="${start}"]`);
    pinned.current = !line;
    if (line) body.scrollTop += line.getBoundingClientRect().top - body.getBoundingClientRect().top;
    else body.scrollTop = body.scrollHeight;
  }, [bodyRef, output, start]);
}
