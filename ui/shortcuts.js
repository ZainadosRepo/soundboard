// Keyboard shortcuts of the window.

import { HeldKeys } from "./keys.js";
import { closeMenus } from "./overlays.js";
import { editorKey, openEditor } from "./editor.js";
import { openSettings } from "./settings.js";
import { master, newSmartSet, toggleInspector, transport } from "./actions.js";
import { MAC, call, ui } from "./store.js";

const heldKeys = new HeldKeys();

export const isTyping = (target) => target instanceof HTMLElement && (target.matches("input:not([type=range], [type=checkbox], [type=radio]), textarea, select") || target.isContentEditable);

function shortcutFor(e, mod) {
  const { selected } = ui.board;
  const plain = !mod && !e.altKey;
  const shortcuts = [
    [mod && e.key === "Enter", () => transport("playSelection")],
    [mod && !e.shiftKey && e.code === "KeyR", () => call("reset_list")],
    [mod && !e.shiftKey && e.key.toLowerCase() === "z", () => ui.board.undo && call("undo_delete")],
    [mod && e.shiftKey && e.code === "KeyD", () => master("toggleAB")],
    [mod && e.key === "ArrowUp", () => master("up")],
    [mod && e.key === "ArrowDown", () => master("down")],
    [mod && e.code === "KeyL", () => selected && call("midi_learn", { id: selected.id })],
    [mod && e.shiftKey && e.code === "KeyN", () => call("add_set")],
    [mod && e.altKey && e.code === "KeyN", newSmartSet],
    [mod && e.shiftKey && e.code === "BracketLeft", () => call("step_set", { forward: false })],
    [mod && e.shiftKey && e.code === "BracketRight", () => call("step_set", { forward: true })],
    [mod && e.code === "KeyI", toggleInspector],
    [mod && e.shiftKey && e.code === "KeyE", () => selected && openEditor(selected.id)],
    [mod && e.key === ",", openSettings],
    [plain && e.key.startsWith("Arrow") && document.activeElement === document.body, () => document.querySelector("#board [tabindex='0']")?.focus()],
    [plain && e.key === " ", () => transport("pauseAll")],
    [plain && e.key === "-", () => transport("fadeOutAll")],
    [plain && e.key === "Escape", () => transport("stopAll")],
  ];
  return shortcuts.find(([when]) => when)?.[1];
}

function onKeyDown(e) {
  if (!ui.board || ui.dialog) return;
  if (e.key === "Escape" && (ui.menu || ui.popover)) return closeMenus();
  const mod = MAC ? e.metaKey : e.ctrlKey;
  const typing = isTyping(e.target);
  if (ui.editor && editorKey(e, mod, typing)) return e.preventDefault();
  if (typing) return;
  // Space is taken: Enter ticks a focused box.
  if (e.key === "Enter" && !mod && e.target.matches?.("[type=checkbox], [type=radio]")) return e.target.click();
  const action = shortcutFor(e, mod);
  if (action) {
    e.preventDefault();
    if (!e.repeat) action();
    return;
  }
  // Tile keys: one letter or digit, without Ctrl/⌘/Alt; Shift pauses.
  if (mod || e.altKey || e.ctrlKey || e.metaKey || e.repeat || e.key.length !== 1) return;
  e.preventDefault();
  call("hotkey", { key: heldKeys.press(e), down: true, shift: e.shiftKey });
}

function onKeyUp(e) {
  const key = heldKeys.release(e);
  if (key) call("hotkey", { key, down: false, shift: false });
  // macOS sends no release for keys let go while ⌘ is down.
  if (MAC && e.key === "Meta") releaseKeys();
}

function releaseKeys() {
  for (const key of heldKeys.releaseAll()) call("hotkey", { key, down: false, shift: false });
}

export function listenToKeys() {
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", releaseKeys);
}
