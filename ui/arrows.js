// Moving between tiles, sets and menu items with the keyboard.

// The item `key` leads to from the one at `index`, given the boxes of all items in order;
// undefined for other keys.
export function neighbour(boxes, index, key) {
  const last = boxes.length - 1;
  if (key === "Home") return 0;
  if (key === "End") return last;
  if (key === "ArrowLeft") return Math.max(index - 1, 0);
  if (key === "ArrowRight") return Math.min(index + 1, last);
  if (key !== "ArrowUp" && key !== "ArrowDown") return undefined;
  const from = boxes[index];
  const down = key === "ArrowDown" ? 1 : -1;
  let best = index;
  let distance = Infinity;
  boxes.forEach((box, i) => {
    const rows = (box.top - from.top) * down;
    // The row counts first: a tile below is reached before a closer one two rows down.
    const total = rows * 1e4 + Math.abs(box.left - from.left);
    if (rows > 1 && total < distance) [best, distance] = [i, total];
  });
  return best;
}

// Moves the focus among `items`; returns the item reached, or undefined for other keys.
export function moveFocus(e, items) {
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return undefined;
  const boxes = items.map((item) => item.getBoundingClientRect());
  const next = neighbour(boxes, Math.max(items.indexOf(document.activeElement), 0), e.key);
  if (next === undefined) return undefined;
  e.preventDefault();
  items[next]?.focus();
  return items[next];
}

// Moves the focus next to an item about to go; returns the item reached, if any.
export function leave(item) {
  const next = item.nextElementSibling ?? item.previousElementSibling;
  next?.focus();
  return next;
}
