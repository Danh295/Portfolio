"use client";

import { Component, cloneElement, isValidElement } from "react";
import { lostKeyboardFocus } from "@/lib/nav";

/**
 * An error boundary for one part of the page (the embedded shell, the egg, the terminal): if it
 * throws while rendering, `fallback` shows in its place and the rest of the page stays up. The
 * route's own error.js (src/app/error.js) catches whatever this doesn't. Render errors only: a
 * throw in an event handler or a timer never reaches a boundary. React itself reports the caught
 * error to the console, so this doesn't log it again; it keeps it in `state.error`. A fallback
 * element gets an `onRetry` that clears the failure and renders the children again; when that
 * render holds and a keyboard press of try again left focus on the page (the button went with
 * the notice), `onRecover` is called to put focus back in the part (its prompt, say). A click or
 * a tap leaves focus alone, so a phone's keyboard doesn't open.
 */
export default class Isolate extends Component {
  state = { failed: false, error: null };

  static getDerivedStateFromError(error) {
    return { failed: true, error };
  }

  retry = () => this.setState({ failed: false, error: null });

  componentDidUpdate(_, prev) {
    if (prev.failed && !this.state.failed && lostKeyboardFocus()) this.props.onRecover?.();
  }

  render() {
    if (!this.state.failed) return this.props.children;
    const { fallback } = this.props;
    return isValidElement(fallback) ? cloneElement(fallback, { onRetry: this.retry }) : fallback;
  }
}
