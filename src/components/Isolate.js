"use client";

import { Component, cloneElement, isValidElement } from "react";

/**
 * An error boundary for one part of the page (the embedded shell, the egg, the terminal): if it
 * throws while rendering, `fallback` shows in its place and the rest of the page stays up. The
 * route's own error.js (src/app/error.js) catches whatever this doesn't. Render errors only: a
 * throw in an event handler or a timer never reaches a boundary. React itself reports the caught
 * error to the console, so this doesn't log it again; it keeps it in `state.error`. A fallback
 * element gets an `onRetry` that clears the failure and renders the children again; when that
 * render holds and try again was pressed without a pointer (a key, or a screen reader's
 * activation: a click whose `detail` is 0) and focus was left on the page (the button went with
 * the notice), `onRecover` is called to put focus back in the part (its prompt, say). A mouse
 * click or a tap leaves focus alone, so a phone's keyboard doesn't open. When the render fails
 * again, the new notice is told (`refocus`) so it takes focus the same way.
 */
export default class Isolate extends Component {
  state = { failed: false, error: null, byKey: false };

  static getDerivedStateFromError(error) {
    return { failed: true, error };
  }

  retry = (e) => this.setState({ failed: false, error: null, byKey: e?.detail === 0 });

  componentDidUpdate(_, prev) {
    const { failed, byKey } = this.state;
    if (!prev.failed || failed || !byKey) return;
    // Recovered from a try again pressed without a pointer: forget the press, so a later failure
    // (in a mouse session, say) doesn't take focus, then put focus back if it fell to the page.
    this.setState({ byKey: false });
    if (document.activeElement === document.body) this.props.onRecover?.();
  }

  render() {
    if (!this.state.failed) return this.props.children;
    const { fallback } = this.props;
    return isValidElement(fallback)
      ? cloneElement(fallback, { onRetry: this.retry, refocus: this.state.byKey })
      : fallback;
  }
}
