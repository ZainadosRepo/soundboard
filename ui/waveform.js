// Waveforms: loading, drawing, and the handles that trim and fade a sound.

import { TrimEditor, columns } from "./editing.js";
import { hold, updateTile } from "./store.js";

const { invoke } = window.__TAURI__.core;
const cache = new Map();

export function loadWaveform(tile, editor) {
  const key = `${tile.fileId}:${editor ? "editor" : "board"}`;
  if (!cache.has(key)) {
    const loading = invoke("waveform", { id: tile.id, editor });
    loading.catch(() => cache.delete(key));
    cache.set(key, loading);
  }
  return cache.get(key);
}

const color = (name) => getComputedStyle(document.documentElement).getPropertyValue(name);
export const pixelRatio = () => window.devicePixelRatio || 1;

function fitCanvas(canvas) {
  const ratio = pixelRatio();
  const width = Math.max(1, Math.floor(canvas.clientWidth * ratio));
  const height = Math.max(1, Math.floor(canvas.clientHeight * ratio));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  return { width, height, ratio };
}

// `view` is { viewport, draft, selection }: the part shown, the settings being dragged and the
// selected range.
export function drawWave(canvas, { peaks, tile, view, playhead, handles = true }) {
  const { width, height, ratio } = fitCanvas(canvas);
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, width, height);
  const { duration } = tile;
  const player = view.draft ?? tile.player;
  const x = (time) => view.viewport.x(time, width);
  const startX = x(player.trimStart);
  const endX = x(duration - player.trimEnd);
  const fadeInX = x(player.trimStart + player.fadeInTime);
  const fadeOutX = x(duration - player.trimEnd - player.fadeOutTime);
  if (!peaks) {
    ctx.fillStyle = color("--muted");
    ctx.font = `${12 * ratio}px system-ui`;
    ctx.fillText("Chargement…", 10 * ratio, height / 2);
  } else {
    const { visible } = view.viewport;
    const [kept, cut] = [color("--paper"), color("--disabled")];
    const middle = height / 2;
    columns(peaks, visible.start / duration, visible.end / duration, width).forEach((bar, i) => {
      ctx.fillStyle = i >= startX && i <= endX ? kept : cut;
      const top = middle - Math.max(bar.high, 0) * middle;
      const bottom = middle - Math.min(bar.low, 0) * middle;
      ctx.fillRect(i, top, 1, Math.max(bottom - top, 1));
    });
  }
  if (view.selection) {
    ctx.fillStyle = color("--selection");
    const from = x(view.selection.start);
    ctx.fillRect(from, 0, Math.max(x(view.selection.end) - from, 1), height);
  }
  ctx.fillStyle = "rgba(0, 0, 0, 0.3)";
  ctx.fillRect(0, 0, Math.max(startX, 0), height);
  ctx.fillRect(endX, 0, Math.max(width - endX, 0), height);
  ctx.strokeStyle = color("--signal");
  ctx.lineWidth = 1.5 * ratio;
  ctx.beginPath();
  ctx.moveTo(startX, height);
  ctx.lineTo(fadeInX, 0);
  ctx.lineTo(fadeOutX, 0);
  ctx.lineTo(endX, height);
  ctx.stroke();
  if (handles) {
    ctx.fillStyle = color("--signal");
    ctx.fillRect(startX - ratio, 0, 2 * ratio, height);
    ctx.fillRect(endX - ratio, 0, 2 * ratio, height);
    const radius = 5.5 * ratio;
    for (const dot of [fadeInX, fadeOutX]) {
      // Whole at the edges of the sound, but not brought back when zoomed past.
      const inside = dot < 0 || dot > width ? dot : Math.min(Math.max(dot, radius), width - radius);
      ctx.beginPath();
      ctx.arc(inside, 9 * ratio, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  if (playhead != null) {
    ctx.fillStyle = color("--playhead");
    ctx.fillRect(x(playhead) - ratio, 0, 2 * ratio, height);
  }
}

function handlesOf(tile, view) {
  const p = view.draft ?? tile.player;
  const d = tile.duration;
  return [
    // Dots first: they sit on top of the bars at the ends of a fade.
    { name: "Fondu d’entrée", dot: true, time: p.trimStart + p.fadeInTime, edit: (e, t, s) => e.settingFadeInEnd(t, s) },
    { name: "Fondu de sortie", dot: true, time: d - p.trimEnd - p.fadeOutTime, edit: (e, t, s) => e.settingFadeOutStart(t, s) },
    { name: "Début", time: p.trimStart, edit: (e, t, s) => e.settingStart(t, s) },
    { name: "Fin", time: d - p.trimEnd, edit: (e, t, s) => e.settingEnd(t, s) },
  ];
}

// Drags the trim bars and fade dots of a canvas: a drag edits a draft, saved once on release.
// `currentTile` is asked at each use, as every board update replaces the tiles.
// `redraw` shows the draft, `onEdit` hears of a finished drag, `elsewhere` gets other presses.
export function handleDrags(canvas, { currentTile, view, redraw, onEdit, elsewhere }) {
  const handleAt = (e) => {
    const tile = currentTile();
    if (!tile) return undefined;
    const box = canvas.getBoundingClientRect();
    const px = e.clientX - box.left;
    const py = e.clientY - box.top;
    return handlesOf(tile, view).find((h) => {
      const hx = view.viewport.x(h.time, box.width);
      return h.dot ? Math.hypot(px - hx, py - 9) <= 9 : Math.abs(px - hx) <= 6;
    });
  };
  canvas.addEventListener("pointermove", (e) => {
    if (e.buttons) return;
    const handle = handleAt(e);
    canvas.style.cursor = handle ? (handle.dot ? "pointer" : "ew-resize") : elsewhere ? "text" : "default";
    canvas.title = handle ? handle.name : "";
  });
  canvas.addEventListener("pointerdown", (down) => {
    if (down.button !== 0) return;
    const handle = handleAt(down);
    if (!handle) {
      elsewhere?.(down);
      return;
    }
    const tile = currentTile();
    canvas.setPointerCapture(down.pointerId);
    const letGo = hold();
    const { width } = canvas.getBoundingClientRect();
    const editor = new TrimEditor(tile.duration);
    const original = structuredClone(tile.player);
    // The handle moves by the pointer's travel, so grabbing it off its centre doesn't make it jump.
    const grabbed = view.viewport.x(handle.time, width);
    const move = (e) => {
      const time = view.viewport.timeAt(grabbed + e.clientX - down.clientX, width);
      view.draft = handle.edit(editor, time, original);
      redraw();
    };
    const up = () => {
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointercancel", up);
      const { draft } = view;
      view.draft = null;
      if (draft) {
        onEdit?.(draft, original);
        updateTile(tile.id, (t) => (t.player = draft));
      }
      redraw();
      letGo();
    };
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", up);
  });
}
