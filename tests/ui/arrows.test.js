import { test } from "node:test";
import assert from "node:assert/strict";
import { neighbour } from "../../ui/arrows.js";

// Seven tiles in rows of three.
const boxes = Array.from({ length: 7 }, (_, i) => ({ left: (i % 3) * 100, top: Math.floor(i / 3) * 90 }));
const from = (index, key) => neighbour(boxes, index, key);

test("arrows follow the rows and columns on screen", () => {
  assert.equal(from(1, "ArrowRight"), 2);
  assert.equal(from(2, "ArrowRight"), 3);
  assert.equal(from(3, "ArrowLeft"), 2);
  assert.equal(from(1, "ArrowDown"), 4);
  assert.equal(from(4, "ArrowUp"), 1);
  assert.equal(from(5, "ArrowDown"), 6);
});

test("arrows stop at the edges", () => {
  assert.equal(from(0, "ArrowLeft"), 0);
  assert.equal(from(0, "ArrowUp"), 0);
  assert.equal(from(6, "ArrowRight"), 6);
  assert.equal(from(6, "ArrowDown"), 6);
  assert.equal(from(4, "Home"), 0);
  assert.equal(from(4, "End"), 6);
  assert.equal(from(4, "a"), undefined);
});
