// The tiles of the shown set, as a grid or a list.

import { html, useState } from "./vendor/preact.js";
import { Button } from "./controls.js";
import { classes, noteName } from "./labels.js";
import { playLength, triggerModifier } from "./editing.js";
import { confirmDialog, showMenu } from "./overlays.js";
import { openEditor } from "./editor.js";
import { editRules } from "./rules.js";
import { openInspector } from "./actions.js";
import { MAC, MOD, call, hold, ui, updateTile } from "./store.js";

// Pointer travel, in pixels, that turns a click into a drag.
const DRAG_THRESHOLD = 5;

export async function deleteTile(tile) {
  const ok = await confirmDialog(`Supprimer « ${tile.title} » ?`, "La copie de son son dans ce set sera supprimée. Cette action est irréversible.", "Supprimer la tuile");
  if (ok) call("delete_tile", { id: tile.id });
}

function tileMenu(tile, x, y) {
  const { board } = ui;
  const toggle = (label, read, write) => ({ label, checked: read(tile), action: () => updateTile(tile.id, (t) => write(t, !read(t))) });
  showMenu(x, y, [
    { label: "Modifier…", action: openInspector },
    { label: "Ouvrir l’éditeur de forme d’onde", shortcut: `${MOD} + Maj + E`, action: () => openEditor(tile.id) },
    ...(board.preListening ? [{ label: board.previewing ? "Arrêter la pré-écoute" : "Pré-écouter", action: () => call("cue", { id: tile.id }) }] : []),
    "sep",
    toggle("Boucle", (t) => t.player.loops, (t, v) => (t.player.loops = v)),
    toggle("Favori", (t) => t.isFavorite, (t, v) => (t.isFavorite = v)),
    toggle("Solo", (t) => t.solo, (t, v) => (t.solo = v)),
    toggle("Maintenir pour jouer", (t) => t.holdToPlay, (t, v) => (t.holdToPlay = v)),
    toggle("Activée", (t) => t.isEnabled, (t, v) => (t.isEnabled = v)),
    { colors: tile.color, pick: (color) => updateTile(tile.id, (t) => (t.color = color)) },
    ...(board.set.smartRules ? [] : ["sep", { label: "Supprimer…", danger: true, action: () => deleteTile(tile) }]),
  ]);
}

// Drops onto the tile laid out closest to the pointer; closest to its own place, the dragged
// tile stays there.
function dropOnNearest(id, board, x, y) {
  let best = null;
  for (const node of board.querySelectorAll("[data-id]")) {
    const box = node.getBoundingClientRect();
    if (node.dataset.id === id) {
      // Its place before the drag moved it.
      const shift = new DOMMatrixReadOnly(getComputedStyle(node).transform);
      box.x -= shift.m41;
      box.y -= shift.m42;
    }
    const distance = Math.hypot(x - (box.x + box.width / 2), y - (box.y + box.height / 2));
    if (!best || distance < best.distance) best = { id: node.dataset.id, distance };
  }
  if (best && best.id !== id) call("move_tile", { id, onto: best.id });
}

// A click plays the tile on release; Hold to Play tiles start on press and stop on release.
// Moving a few pixels before releasing drags the tile to another place instead.
function usePress(tile) {
  const [press, setPress] = useState(null);
  const onPointerDown = (down) => {
    if (down.button !== 0) return;
    const node = down.currentTarget;
    node.setPointerCapture(down.pointerId);
    const letGo = hold();
    const modifier = triggerModifier(down, MAC);
    const startsOnPress = tile.isEnabled && tile.holdToPlay && ui.board.set.displayMode !== "list";
    let dragging = false;
    setPress({});
    if (startsOnPress) call("press", { id: tile.id, modifier });
    const move = (e) => {
      const dx = e.clientX - down.clientX;
      const dy = e.clientY - down.clientY;
      if (!dragging && Math.hypot(dx, dy) <= DRAG_THRESHOLD) return;
      dragging = true;
      setPress({ transform: `translate(${dx}px, ${dy}px)` });
    };
    const end = (e) => {
      node.removeEventListener("pointermove", move);
      node.removeEventListener("pointerup", end);
      node.removeEventListener("pointercancel", end);
      const released = e.type === "pointerup";
      if (dragging && released) dropOnNearest(tile.id, node.closest(".board"), e.clientX, e.clientY);
      else if (!dragging && !startsOnPress && released) call("press", { id: tile.id, modifier });
      if (startsOnPress) call("release", { id: tile.id });
      setPress(null);
      letGo();
    };
    node.addEventListener("pointermove", move);
    node.addEventListener("pointerup", end);
    node.addEventListener("pointercancel", end);
  };
  return {
    pressed: classes(press && "pressed", press?.transform && "dragging"),
    handlers: {
      style: { transform: press?.transform ?? "" },
      onPointerDown,
      onDblClick: openInspector,
      onContextMenu: (e) => {
        e.preventDefault();
        call("select_tile", { id: tile.id });
        tileMenu(tile, e.clientX, e.clientY);
      },
    },
  };
}

const tileState = (tile, selected) => classes(!tile.isEnabled && "disabled", tile.state === "playing" && "playing", selected && "selected");

const STATE_SYMBOLS = { playing: "🔊", paused: "⏸" };

function Keys({ tile }) {
  return html`
    ${tile.hotkey && html`<span class="key">${tile.hotkey.toUpperCase()}</span>`}
    ${tile.midiTrigger && html`<span class="key">♪ ${noteName(tile.midiTrigger.note)}</span>`}
  `;
}

function GridTile({ tile, selected }) {
  const { pressed, handlers } = usePress(tile);
  return html`
    <div class=${classes(`tile color-${tile.color}`, tileState(tile, selected), pressed)} data-id=${tile.id} title="Clic : lancer/arrêter · Maj-clic : pause · ${MOD}-clic : fondu de sortie" ...${handlers}>
      <div class="keys"><${Keys} tile=${tile} /></div>
      <div class="state">${STATE_SYMBOLS[tile.state]}</div>
      ${tile.icon && html`<div class="icon">${tile.icon}</div>`}
      <div class="title">${tile.title}</div>
      <div class="badges">${tile.player.loops && html`<span>🔁</span>`}${tile.solo && html`<span>Ⓢ</span>`}${tile.holdToPlay && html`<span>✋</span>`}</div>
    </div>`;
}

function ListRow({ tile, number, selected }) {
  const { pressed, handlers } = usePress(tile);
  const played = tile.lastPlayed != null;
  return html`
    <div class=${classes("row", tileState(tile, selected), played && "played", pressed)} data-id=${tile.id} ...${handlers}>
      <span class="number">${number}</span>
      <span class="swatch color-${tile.color}"></span>
      <span class="icon">${tile.icon || " "}</span>
      <span class="title">${tile.title}</span>
      ${tile.player.loops && html`<span>🔁</span>`}
      <${Keys} tile=${tile} />
      <span class="state">${STATE_SYMBOLS[tile.state]}</span>
      <span class="length">${playLength(tile.duration, tile.player)}</span>
      <span class=${classes("mark", played && "done")} title=${played ? "Déjà joué" : "Pas encore joué"}>${played ? "●" : "○"}</span>
    </div>`;
}

function Empty({ set }) {
  if (set.smartRules) {
    return html`
      <div class="empty">
        <strong>Aucune tuile ne correspond</strong>
        <span>Ce smart set montre les tuiles des autres sets qui suivent ses règles.</span>
        <${Button} label="Modifier les règles…" onClick=${() => editRules(set.id)} />
      </div>`;
  }
  return html`
    <div class="empty">
      <strong>Déposez des fichiers audio ici</strong>
      <span>Chaque fichier devient une tuile : cliquez dessus pour la lancer ou l’arrêter. Déposez un set pour l’ouvrir.</span>
      <${Button} label="Ajouter des sons…" onClick=${() => call("choose_sounds")} />
    </div>`;
}

export function Board({ board }) {
  const { set } = board;
  const list = set.displayMode === "list";
  const isSelected = (tile) => board.selected?.id === tile.id;
  const unselect = (e) => {
    if (e.target === e.currentTarget) call("select_tile", { id: null });
  };
  return html`
    <section id="board" class="board" aria-live="polite" onClick=${unselect}>
      ${!set.tiles.length && html`<${Empty} set=${set} />`}
      ${set.tiles.length > 0 && !list && html`<div class="grid" key="grid">${set.tiles.map((tile) => html`<${GridTile} key=${tile.id} tile=${tile} selected=${isSelected(tile)} />`)}</div>`}
      ${set.tiles.length > 0 && list && html`<div class="list" key="list">${set.tiles.map((tile, i) => html`<${ListRow} key=${tile.id} number=${i + 1} tile=${tile} selected=${isSelected(tile)} />`)}</div>`}
    </section>`;
}
