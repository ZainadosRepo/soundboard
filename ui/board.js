// The tiles of the shown set, as a grid or a list.

import { html, useState } from "./vendor/preact.js";
import { leave, moveFocus } from "./arrows.js";
import { Button, useSelectionFocus } from "./controls.js";
import { playLength, triggerModifier } from "./editing.js";
import { Icon } from "./icons.js";
import { classes, noteName } from "./labels.js";
import { showMenu } from "./overlays.js";
import { openEditor } from "./editor.js";
import { editRules } from "./rules.js";
import { openInspector } from "./actions.js";
import { DELETE, MAC, MOD, call, hold, isDelete, ui, updateTile } from "./store.js";

// Pointer travel, in pixels, that turns a click into a drag.
const DRAG_THRESHOLD = 5;

export const deleteTile = (id) => call("delete_tile", { id });

function tileMenu(tile, x, y) {
  const { board } = ui;
  const toggle = (label, read, write) => ({ label, checked: read(tile), action: () => updateTile(tile.id, (t) => write(t, !read(t))) });
  showMenu(x, y, [
    { label: "Modifier", shortcut: `${MOD} + I`, action: openInspector },
    { label: "Découper et fondre", shortcut: `${MOD} + Maj + E`, action: () => openEditor(tile.id) },
    ...(board.preListening ? [{ label: board.previewing ? "Arrêter la pré-écoute" : "Pré-écouter", action: () => call("cue", { id: tile.id }) }] : []),
    "sep",
    toggle("Boucle", (t) => t.player.loops, (t, v) => (t.player.loops = v)),
    toggle("Favori", (t) => t.isFavorite, (t, v) => (t.isFavorite = v)),
    toggle("Solo", (t) => t.solo, (t, v) => (t.solo = v)),
    toggle("Maintenir pour jouer", (t) => t.holdToPlay, (t, v) => (t.holdToPlay = v)),
    toggle("Activée", (t) => t.isEnabled, (t, v) => (t.isEnabled = v)),
    { colors: tile.color, pick: (color) => updateTile(tile.id, (t) => (t.color = color)) },
    ...(board.set.smartRules ? [] : ["sep", { label: "Supprimer", shortcut: DELETE, danger: true, action: () => deleteTile(tile.id) }]),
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
  // Enter plays; Space stays Pause All everywhere.
  const onKeyDown = (e) => {
    if (e.target !== e.currentTarget || e.key !== "Enter" || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    if (e.repeat) return;
    call("press", { id: tile.id, modifier: triggerModifier(e, MAC) });
    if (!tile.isEnabled || !tile.holdToPlay || ui.board.set.displayMode === "list") return;
    // On the window, as the tile may be gone by the time the key is released.
    const end = (up) => {
      if (up.type === "keyup" && up.key !== "Enter") return;
      window.removeEventListener("keyup", end);
      window.removeEventListener("blur", end);
      call("release", { id: tile.id });
    };
    window.addEventListener("keyup", end);
    window.addEventListener("blur", end);
  };
  return {
    pressed: classes(press && "pressed", press?.transform && "dragging"),
    handlers: {
      role: "option",
      "data-id": tile.id,
      "aria-label": classes(tile.title, STATES[tile.state]?.label, !tile.isEnabled && "désactivée"),
      style: { transform: press?.transform ?? "" },
      onPointerDown,
      onKeyDown,
      onDblClick: openInspector,
      onContextMenu: (e) => {
        e.preventDefault();
        call("select_tile", { id: tile.id });
        tileMenu(tile, e.clientX, e.clientY);
      },
    },
  };
}

const STATES = {
  playing: { icon: "volume", label: "(en lecture)" },
  paused: { icon: "pause", label: "(en pause)" },
};

const State = ({ tile }) => html`<span class="state">${STATES[tile.state] && html`<${Icon} name=${STATES[tile.state].icon} />`}</span>`;

const tileClasses = (tile, selected) => classes(!tile.isEnabled && "disabled", tile.state, selected && "selected");

const Keys = ({ tile }) => html`
  ${tile.hotkey && html`<kbd>${tile.hotkey.toUpperCase()}</kbd>`}
  ${tile.midiTrigger && html`<kbd><${Icon} name="midi" size="12" />${noteName(tile.midiTrigger.note)}</kbd>`}
`;

const Marks = ({ tile }) => html`
  <span class="marks">
    ${tile.player.loops && html`<span title="Boucle"><${Icon} name="loop" size="14" /></span>`}
    ${tile.holdToPlay && html`<span title="Maintenir pour jouer"><${Icon} name="hold" size="14" /></span>`}
    ${tile.solo && html`<span title="Arrête les autres sons">Solo</span>`}
  </span>`;

function GridTile({ tile, selected, focusable }) {
  const { pressed, handlers } = usePress(tile);
  return html`
    <div class=${classes(`tile color-${tile.color}`, tileClasses(tile, selected), pressed)} title="Clic : lancer ou arrêter. Maj-clic : pause. ${MOD}-clic : fondu de sortie." tabindex=${focusable ? 0 : -1} aria-selected=${selected} ...${handlers}>
      <span class="keys"><${Keys} tile=${tile} /></span>
      <${State} tile=${tile} />
      ${tile.icon && html`<span class="emoji">${tile.icon}</span>`}
      <span class="title">${tile.title}</span>
      <${Marks} tile=${tile} />
    </div>`;
}

function ListRow({ tile, number, selected, focusable }) {
  const { pressed, handlers } = usePress(tile);
  const played = tile.lastPlayed != null;
  const onMore = (e) => {
    const box = e.currentTarget.getBoundingClientRect();
    call("select_tile", { id: tile.id });
    tileMenu(tile, box.left, box.bottom + 4);
  };
  return html`
    <div class=${classes("row", tileClasses(tile, selected), pressed)} tabindex=${focusable ? 0 : -1} aria-selected=${selected} ...${handlers}>
      <span class="number">${number}</span>
      <span class="swatch color-${tile.color}"></span>
      <span class="emoji">${tile.icon}</span>
      <span class="title">${tile.title}</span>
      <${Marks} tile=${tile} />
      <${Keys} tile=${tile} />
      <${State} tile=${tile} />
      <span class="length">${playLength(tile.duration, tile.player)}</span>
      <span class=${classes("played", played && "done")} title=${played ? "Déjà joué" : "Pas encore joué"}><${Icon} name=${played ? "played" : "unplayed"} /></span>
      <${Button} icon="more" kind="more" title="Modifier, supprimer…" tabindex="-1" aria-hidden="true" onPointerDown=${(e) => e.stopPropagation()} onDblClick=${(e) => e.stopPropagation()} onClick=${onMore} />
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
      <span>Chaque fichier devient une tuile. Un set exporté s’ouvre de la même façon.</span>
      <${Button} label="Ajouter des sons…" onClick=${() => call("choose_sounds")} />
    </div>`;
}

export function Board({ board }) {
  const { set, selected } = board;
  const list = set.displayMode === "list";
  const Item = list ? ListRow : GridTile;
  // One tile is reached with Tab, the others from it with the arrows.
  const focusable = set.tiles.some((t) => t.id === selected?.id) ? selected.id : set.tiles[0]?.id;
  const { ref, moving } = useSelectionFocus(selected?.id);
  const unselect = (e) => {
    if (e.target === e.currentTarget || e.target.matches(".grid, .list")) call("select_tile", { id: null });
  };
  const onKeyDown = (e) => {
    const { id } = e.target.dataset;
    if (!id) return;
    let reached;
    if (isDelete(e)) {
      // Tiles of a smart set belong to other sets: they are deleted there. A key held down
      // deletes only one.
      if (e.repeat || set.smartRules) return;
      reached = leave(e.target);
      deleteTile(id);
    } else {
      reached = moveFocus(e, [...e.currentTarget.children]);
    }
    if (reached && reached !== e.target) moving(call("select_tile", { id: reached.dataset.id }));
  };
  return html`
    <section id="board" class="board" onClick=${unselect}>
      ${set.tiles.length > 0
        ? html`
            <div ref=${ref} class=${list ? "list" : "grid"} key=${set.displayMode} role="listbox" aria-label="Tuiles de ${set.title}" onKeyDown=${onKeyDown}>
              ${set.tiles.map((tile, i) => html`<${Item} key=${tile.id} number=${i + 1} tile=${tile} selected=${selected?.id === tile.id} focusable=${tile.id === focusable} />`)}
            </div>`
        : html`<${Empty} set=${set} />`}
    </section>`;
}
