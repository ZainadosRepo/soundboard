import { test } from "node:test";
import assert from "node:assert/strict";
import { HeldKeys, tileKey } from "../../ui/keys.js";

test("top-row digits are read by position", () => {
  assert.equal(tileKey({ key: "&", code: "Digit1" }), "1");
  assert.equal(tileKey({ key: "a", code: "KeyQ" }), "a");
});

test("a release ends its press whatever the modifiers by then", () => {
  const held = new HeldKeys();
  assert.equal(held.press({ key: "a", code: "KeyQ" }), "a");
  assert.equal(held.release({ key: "A", code: "KeyQ", shiftKey: true, ctrlKey: true }), "a");
  assert.equal(held.release({ key: "a", code: "KeyQ" }), undefined, "only once");
});

test("losing the window releases every key", () => {
  const held = new HeldKeys();
  held.press({ key: "a", code: "KeyQ" });
  held.press({ key: "&", code: "Digit1" });
  assert.deepEqual(held.releaseAll(), ["a", "1"]);
  assert.deepEqual(held.releaseAll(), []);
});
