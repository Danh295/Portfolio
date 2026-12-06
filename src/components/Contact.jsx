"use client";

import { useEffect, useState } from "react";
import { site } from "@/config/site";
import { copyText } from "@/lib/copyText";
import styles from "./Contact.module.css";

/**
 * The email address as plain, selectable text with a copy button, in the page's footer: the
 * bottom bar's `email ↗` link only opens a mail app (and the address was only in its tooltip,
 * which a phone never shows). `note` is the copy button's feedback for a moment.
 */
export default function Contact() {
  // `n` counts copies, so a second copy while the note shows restarts the timer. `said` is what
  // the live region reads: each copy empties it and fills it a moment later, so a repeat is new
  // text being added (a region whose text stays the same, or only flips an invisible mark, may
  // not be read out again; that it is read out is an inference, no browser here can hear it).
  const [{ note, n, said }, setState] = useState({ note: null, n: 0, said: false });

  useEffect(() => {
    if (!n) return;
    const say = setTimeout(() => setState((s) => ({ ...s, said: true })), 100);
    const t = setTimeout(() => setState((s) => ({ ...s, note: null, said: false })), 2000);
    return () => {
      clearTimeout(say);
      clearTimeout(t);
    };
  }, [n]);

  return (
    <span className={styles.contact}>
      <span>contact </span>
      <a href={`mailto:${site.email}`} className={styles.address} data-contact-address="">
        {site.email}
      </a>
      <button
        type="button"
        className={styles.copy}
        data-contact-copy=""
        onClick={async () => {
          const ok = await copyText(site.email, navigator);
          setState((s) => ({ note: ok ? "copied" : "failed", n: s.n + 1, said: false }));
        }}
      >
        {note === "copied" ? "copied" : note === "failed" ? "copy failed: select it" : "copy"}
      </button>
      <span className="sr-only" role="status">
        {!said ? "" : note === "copied" ? "email address copied" : "copy failed"}
      </span>
    </span>
  );
}
