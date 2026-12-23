// What the window shows, and the calls to the app.

const { invoke } = window.__TAURI__.core;

export const MAC = navigator.userAgent.includes("Mac");
export const MOD = MAC ? "⌘" : "Ctrl";

// Mac laptops have no Delete key.
export const DELETE = MAC ? "⌫" : "Suppr";
export const isDelete = (e) => e.key === "Delete" || (MAC && e.key === "Backspace");

export const ui = {
  // The last board sent by the app; null until it answers.
  board: null,
  inspectorOpen: false,
  renaming: null,
  editor: null,
  menu: null,
  popover: null,
  dialog: null,
  commandError: null,
  updateLater: false,
  installing: false,
  // Files are being dragged over the window.
  dropping: false,
};

let draw = () => {};
let queued = false;
let holds = 0;

// Draws are grouped in a microtask: an input removed by one loses the focus and asks for another.
export function refresh() {
  if (queued) return;
  queued = true;
  queueMicrotask(() => {
    queued = false;
    draw();
  });
}

export function onDraw(render) {
  draw = render;
}

export function update(changes) {
  Object.assign(ui, changes);
  refresh();
}

// While a tile is held or dragged the board isn't redrawn: a controller changing the set would
// remove the tile under the pointer, and its release would never be seen.
export const isHolding = () => holds > 0;

export function hold() {
  holds++;
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    holds--;
    refresh();
  };
}

export async function call(command, args) {
  try {
    return await invoke(command, args);
  } catch (error) {
    reportError(String(error));
    return undefined;
  }
}

export function reportError(message) {
  update({ commandError: message });
}

export function tileById(id) {
  if (ui.board?.selected?.id === id) return ui.board.selected;
  return ui.board?.set.tiles.find((t) => t.id === id);
}

export function updateTile(id, change) {
  const tile = tileById(id);
  if (!tile) return;
  // The stored tile, without what the board adds to show it.
  const { state: _state, duration: _duration, ...stored } = tile;
  const edited = structuredClone(stored);
  change(edited);
  call("update_tile", { tile: edited });
}
