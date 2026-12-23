// The waveform editor, over the whole window.

import { html, useEffect, useLayoutEffect, useRef, useState } from "./vendor/preact.js";
import { Button } from "./controls.js";
import { TrimEditor, Viewport, range, seconds } from "./editing.js";
import { closeMenus } from "./overlays.js";
import { drawWave, handleDrags, loadWaveform, pixelRatio } from "./waveform.js";
import { MOD, call, reportError, tileById, ui, update, updateTile } from "./store.js";

const { invoke } = window.__TAURI__.core;
const SCAN_STEP = 5;
const FINE_SCAN_STEP = 1;
const PLAYHEAD_INTERVAL = 50;
let sessions = 0;

const editorTile = () => ui.editor && tileById(ui.editor.id);
const refresh = () => ui.editor?.refresh?.();

export async function openEditor(id) {
  const tile = tileById(id);
  if (!tile) return;
  if (tile.duration == null) {
    reportError("Éditeur indisponible : la durée du son n’est pas encore connue, ou le fichier est illisible.");
    return;
  }
  closeMenus();
  const editor = { id, session: ++sessions, view: { viewport: new Viewport(tile.duration), draft: null, selection: null }, undo: [], redo: [], peaks: null, playhead: null };
  update({ editor });
  try {
    editor.peaks = await loadWaveform(tile, true);
  } catch (error) {
    reportError(`Forme d’onde indisponible : ${error}`);
  }
  refresh();
}

function closeEditor() {
  if (!ui.editor) return;
  if (ui.board.previewing) call("stop_preview");
  update({ editor: null });
}

function record(before, after) {
  ui.editor.undo.push({ before, after });
  ui.editor.redo = [];
}

// One edit, that Ctrl/⌘ + Z takes back.
function apply(edit) {
  const tile = editorTile();
  if (!tile) return;
  const before = structuredClone(tile.player);
  const after = edit(new TrimEditor(tile.duration), tile.player, ui.editor.view.selection);
  record(before, after);
  updateTile(tile.id, (t) => (t.player = after));
}

const crop = () => apply((e, player, selection) => e.cropping(selection, player));
const fadeIn = () => apply((e, player, selection) => e.fadingIn(selection, player));
const fadeOut = () => apply((e, player, selection) => e.fadingOut(selection, player));
const revert = () => apply((e, player) => e.reverting(player));

function undo(redo) {
  const { editor } = ui;
  const step = (redo ? editor.redo : editor.undo).pop();
  if (!step) return;
  (redo ? editor.undo : editor.redo).push(step);
  updateTile(editor.id, (t) => (t.player = redo ? step.after : step.before));
}

const scan = (distance) => call("scan", { id: ui.editor.id, seconds: distance });

function togglePreview() {
  const tile = editorTile();
  if (!tile) return;
  if (ui.board.previewing) {
    call("stop_preview");
    return;
  }
  const { selection } = ui.editor.view;
  const start = selection ? selection.start : tile.player.trimStart;
  const end = selection ? selection.end : tile.duration - tile.player.trimEnd;
  call("preview", { id: tile.id, start, end });
}

// Drag to select; a click without dragging clears the selection; Alt-click moves the playback.
function selectOrJump(down) {
  const canvas = down.currentTarget;
  const box = canvas.getBoundingClientRect();
  const { view, id } = ui.editor;
  const timeAt = (e) => view.viewport.timeAt(e.clientX - box.left, box.width);
  if (down.altKey) {
    call("jump", { id, time: timeAt(down) });
    return;
  }
  canvas.setPointerCapture(down.pointerId);
  const anchor = timeAt(down);
  view.selection = null;
  const move = (e) => {
    const span = range(anchor, timeAt(e));
    view.selection = span.end > span.start ? span : null;
    refresh();
  };
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("pointerup", () => canvas.removeEventListener("pointermove", move), { once: true });
  refresh();
}

function drawOverview(canvas, { peaks, view }, tile) {
  drawWave(canvas, { peaks, tile, view: { viewport: new Viewport(tile.duration), draft: null, selection: null }, handles: false });
  const ctx = canvas.getContext("2d");
  const ratio = pixelRatio();
  const { start, end } = view.viewport.visible;
  const x = (time) => (time / tile.duration) * canvas.width;
  ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue("--signal");
  ctx.lineWidth = 1.5 * ratio;
  ctx.strokeRect(x(start), ratio, Math.max(x(end - start), 2), canvas.height - 2 * ratio);
}

function Tool({ action, ...button }) {
  const onClick = () => {
    action();
    refresh();
  };
  return html`<${Button} kind="tool" ...${button} onClick=${onClick} />`;
}

function Tools({ editor, previewing }) {
  const { viewport, selection } = editor.view;
  const none = !selection;
  return html`
    <div class="editor-tools">
      <div role="group" aria-label="Écoute">
        <${Tool} icon="back" label="5 s" title="Reculer (←, ou Maj + ← pour 1 s)" action=${() => scan(-SCAN_STEP)} />
        <${Tool} icon=${previewing ? "stop" : "play"} label=${previewing ? "Arrêter" : "Écouter"} title="Écoute la sélection, ou le son découpé (${MOD} + Entrée)" action=${togglePreview} />
        <${Tool} icon="forward" label="5 s" title="Avancer (→, ou Maj + → pour 1 s)" action=${() => scan(SCAN_STEP)} />
      </div>
      <div role="group" aria-label="Découpe">
        <${Tool} label="Garder la sélection" title="${MOD} + Maj + X" disabled=${none} action=${crop} />
        <${Tool} label="Fondu d’entrée" title="${MOD} + Maj + I" disabled=${none} action=${fadeIn} />
        <${Tool} label="Fondu de sortie" title="${MOD} + Maj + O" disabled=${none} action=${fadeOut} />
        <${Tool} label="Tout rétablir" title="Retire découpe et fondus. Le fichier son n’est jamais modifié." action=${revert} />
      </div>
      <div role="group" aria-label="Zoom">
        <${Tool} icon="zoomOut" title="Zoom arrière (${MOD} + -)" aria-label="Zoom arrière" action=${() => viewport.zoomOut()} />
        <${Tool} icon="zoomIn" title="Zoom avant (${MOD} + +)" aria-label="Zoom avant" action=${() => viewport.zoomIn()} />
        <${Tool} label="Sélection" title="Zoomer sur la sélection (${MOD} + Alt + =)" disabled=${none} action=${() => viewport.zoomTo(selection)} />
        <${Tool} label="Tout" title="Voir tout le son (${MOD} + Alt + -)" action=${() => viewport.zoomToFit()} />
      </div>
    </div>`;
}

function Readouts({ tile, view }) {
  const p = view.draft ?? tile.player;
  const { selection } = view;
  return html`
    <div class="editor-foot">
      <span>Début <b>${seconds(p.trimStart)}</b></span>
      <span>Fin <b>${seconds(tile.duration - p.trimEnd)}</b></span>
      <span>Fondu d’entrée <b>${seconds(p.fadeInTime)}</b></span>
      <span>Fondu de sortie <b>${seconds(p.fadeOutTime)}</b></span>
      ${selection && html`<span>Sélection <b>${seconds(selection.end - selection.start)}</b></span>`}
      <span class="hint">Glisser : sélectionner. Points orange : fondus. Alt-clic : déplacer la lecture. ${MOD} + molette : zoomer.</span>
    </div>`;
}

function Waves({ editor, tile }) {
  const main = useRef(null);
  const overview = useRef(null);
  const { viewport } = editor.view;
  const drawMain = () => {
    const current = editorTile();
    if (current && main.current) drawWave(main.current, { ...editor, tile: current });
  };
  const draw = () => {
    drawMain();
    const current = editorTile();
    if (current && overview.current) drawOverview(overview.current, editor, current);
  };
  useLayoutEffect(draw);
  useEffect(() => {
    handleDrags(main.current, { currentTile: editorTile, view: editor.view, redraw: refresh, onEdit: (after, before) => record(before, after), elsewhere: selectOrJump });
    const resized = new ResizeObserver(draw);
    resized.observe(main.current);
    // Follows the playback.
    const timer = setInterval(async () => {
      const sounding = ui.board.previewing || editorTile()?.state === "playing";
      const next = sounding ? await invoke("playhead", { id: editor.id }).catch(() => null) : null;
      if (next === editor.playhead) return;
      editor.playhead = next;
      drawMain();
    }, PLAYHEAD_INTERVAL);
    return () => {
      resized.disconnect();
      clearInterval(timer);
    };
  }, []);

  const onWheel = (e) => {
    e.preventDefault();
    const box = main.current.getBoundingClientRect();
    if (e.ctrlKey || e.metaKey) viewport.zoomBy(Math.exp(-e.deltaY / 300), (e.clientX - box.left) / box.width);
    else viewport.scroll(((e.deltaX || e.deltaY) / box.width) * viewport.length);
    refresh();
  };
  const centreOn = (e) => {
    if (!e.buttons) return;
    const box = overview.current.getBoundingClientRect();
    const centre = Math.min(Math.max((e.clientX - box.left) / box.width, 0), 1) * tile.duration;
    viewport.scroll(centre - (viewport.visible.start + viewport.visible.end) / 2);
    refresh();
  };
  const onPress = (e) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    centreOn(e);
  };
  return html`
    <div class="main-wave"><canvas ref=${main} onWheel=${onWheel}></canvas></div>
    <div class="overview" title="Cliquer ou glisser pour se déplacer">
      <canvas ref=${overview} onPointerDown=${onPress} onPointerMove=${centreOn}></canvas>
    </div>`;
}

export function Editor({ editor }) {
  const [, redraw] = useState(0);
  editor.refresh = () => redraw((n) => n + 1);
  const tile = editorTile();
  if (!tile) {
    return html`
      <div id="editor" class="editor">
        <div class="empty">Cette tuile n’existe plus.<${Button} label="Fermer" onClick=${closeEditor} /></div>
      </div>`;
  }
  return html`
    <div id="editor" class="editor">
      <div class="editor-head">
        <h2>${tile.title}</h2>
        <${Button} icon="close" kind="tool" label="Fermer" title="Échap, quand rien ne joue" onClick=${closeEditor} />
      </div>
      <${Tools} editor=${editor} previewing=${ui.board.previewing} />
      <${Waves} editor=${editor} tile=${tile} />
      <${Readouts} tile=${tile} view=${editor.view} />
    </div>`;
}

// Keys of the open editor; true when handled. Tile keys are off here, but not Pause All and
// Fade Out All.
export function editorKey(e, mod, typing) {
  if (!editorTile()) return false;
  const { viewport, selection } = ui.editor.view;
  const withSelection = (action) => () => selection && action();
  // By its letter: Z is elsewhere on an AZERTY keyboard.
  const z = e.key.toLowerCase() === "z";
  const step = e.shiftKey ? FINE_SCAN_STEP : SCAN_STEP;
  const shortcuts = [
    [e.key === "Escape", () => (ui.board.sounding ? call("transport", { action: "stopAll" }) : closeEditor())],
    [mod && e.key === "Enter", togglePreview],
    [mod && e.altKey && e.key === "-", () => viewport.zoomToFit()],
    [mod && e.altKey && (e.key === "=" || e.key === "+"), withSelection(() => viewport.zoomTo(selection))],
    [mod && !e.altKey && e.key === "-", () => viewport.zoomOut()],
    [mod && !e.altKey && (e.key === "=" || e.key === "+"), () => viewport.zoomIn()],
    [mod && e.shiftKey && e.code === "KeyX", withSelection(crop)],
    [mod && e.shiftKey && e.code === "KeyI", withSelection(fadeIn)],
    [mod && e.shiftKey && e.code === "KeyO", withSelection(fadeOut)],
    [mod && e.shiftKey && z, () => undo(true)],
    [mod && !e.shiftKey && z, () => undo(false)],
    [!mod && e.key === "ArrowLeft", () => scan(-step)],
    [!mod && e.key === "ArrowRight", () => scan(step)],
  ];
  const hit = shortcuts.find(([when]) => when);
  if (!hit) return !typing && e.key.length === 1 && !mod && e.key !== " " && e.key !== "-";
  hit[1]();
  refresh();
  return true;
}
