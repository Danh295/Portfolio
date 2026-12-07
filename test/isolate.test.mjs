import { test } from "node:test";
import assert from "node:assert/strict";
import Isolate from "@/components/Isolate";

// A class boundary is plain JS until React drives it, so its rule can be pinned here.
const make = (props) => {
  const b = new Isolate(props);
  return b;
};

test("Isolate shows its children until a render throws", () => {
  const b = make({ children: "kids", fallback: "fallback" });
  assert.equal(b.state.failed, false);
  assert.equal(b.render(), "kids");
});

test("a render error flips it to the fallback, and only the fallback", () => {
  const b = make({ children: "kids", fallback: "fallback" });
  b.state = { ...b.state, ...Isolate.getDerivedStateFromError(new Error("boom")) };
  assert.equal(b.state.failed, true);
  assert.equal(b.render(), "fallback");
});

test("a failed boundary hands its fallback a retry that brings the children back", () => {
  const b = make({ children: "kids", fallback: "fallback" });
  b.setState = (s) => (b.state = { ...b.state, ...s });
  b.state = { ...b.state, ...Isolate.getDerivedStateFromError(new Error("boom")) };
  assert.equal(b.state.error.message, "boom");
  b.retry();
  assert.equal(b.state.failed, false);
  assert.equal(b.render(), "kids");
});

// A keyboard (or screen reader) try again is remembered only until it has done its work: a later
// failure of the same part, in a mouse session, must not take focus.
test("a recovered keyboard try again is forgotten, so a later failure doesn't take focus", () => {
  const prevDoc = globalThis.document;
  globalThis.document = { activeElement: "body", body: "body" };
  try {
    let recovered = 0;
    const b = make({ children: "kids", fallback: "fallback", onRecover: () => recovered++ });
    b.setState = (s) => (b.state = { ...b.state, ...s });
    b.state = { ...b.state, ...Isolate.getDerivedStateFromError(new Error("boom")) };
    const failed = b.state;
    b.retry({ detail: 0 });
    b.componentDidUpdate({}, failed);
    assert.equal(recovered, 1, "focus is put back after the keyboard try again");
    assert.equal(b.state.byKey, false, "and the key press is forgotten");
  } finally {
    globalThis.document = prevDoc;
  }
});
