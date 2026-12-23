// Entry point: draws the window at each change of the board.

import { html, render } from "./vendor/preact.js";
import { Board } from "./board.js";
import { Deck } from "./deck.js";
import { Editor } from "./editor.js";
import { Inspector } from "./inspector.js";
import { Notices, Overlays, closeMenus } from "./overlays.js";
import { Sidebar } from "./sidebar.js";
import { Toolbar } from "./toolbar.js";
import { isTyping, listenToKeys } from "./shortcuts.js";
import { isHolding, onDraw, ui, update } from "./store.js";

const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
const $ = (id) => document.getElementById(id);

function App() {
  const { board, editor, inspectorOpen } = ui;
  return html`
    <div class="app" inert=${!!editor}>
      <${Sidebar} board=${board} />
      <main class="main">
        <${Toolbar} board=${board} />
        <${Board} board=${board} />
        ${ui.dropping && html`<div class="drop-hint"></div>`}
      </main>
      ${inspectorOpen && html`<${Inspector} board=${board} />`}
    </div>
    ${editor && html`<${Editor} key=${editor.session} editor=${editor} />`}`;
}

onDraw(() => {
  if (!ui.board) return;
  render(html`<${Notices} board=${ui.board} />`, $("notices"));
  render(html`<${Deck} board=${ui.board} />`, $("deck"));
  render(html`<${Overlays} />`, $("overlays"));
  if (!isHolding()) render(html`<${App} />`, $("screen"));
});

// Updates sent from two threads can arrive in the wrong order.
function show(board) {
  if (!ui.board || board.revision >= ui.board.revision) update({ board });
}

listenToKeys();
window.addEventListener("pointerdown", (e) => {
  if (!e.target.closest("#menu, #popover")) closeMenus();
});
window.addEventListener("blur", closeMenus);
document.addEventListener("contextmenu", (e) => {
  if (!isTyping(e.target)) e.preventDefault();
});
listen("tauri://drag-enter", () => update({ dropping: true }));
listen("tauri://drag-leave", () => update({ dropping: false }));
listen("tauri://drag-drop", () => update({ dropping: false }));

// Listening first: a change made while the first board is on its way would be missed.
await listen("board", (event) => show(event.payload));
show(await invoke("snapshot"));
