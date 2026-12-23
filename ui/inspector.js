// The panel that edits the selected tile.

import { html, useEffect, useLayoutEffect, useRef, useState } from "./vendor/preact.js";
import { Button, Check, Select, Slider, keepKeys, useLiveValue } from "./controls.js";
import { COLORS, noteName, percent } from "./labels.js";
import { Viewport, seconds } from "./editing.js";
import { tileKey } from "./keys.js";
import { deleteTile } from "./board.js";
import { openEditor } from "./editor.js";
import { drawWave, handleDrags, loadWaveform } from "./waveform.js";
import { MOD, call, tileById, updateTile } from "./store.js";

function TextField({ tile, label, field, multiline, placeholder }) {
  const ref = useLiveValue(tile[field] ?? "");
  const Tag = multiline ? "textarea" : "input";
  return html`
    <label class="field">
      <span>${label}</span>
      <${Tag} ref=${ref} placeholder=${placeholder} onKeyDown=${keepKeys} onInput=${(e) => updateTile(tile.id, (t) => (t[field] = e.target.value))} />
    </label>`;
}

function Volume({ tile, label, field }) {
  return html`
    <label class="field">
      <span>${label}</span>
      <${Slider} value=${tile.player[field]} min="0" max="1" step="0.01" onInput=${(value) => updateTile(tile.id, (t) => (t.player[field] = value))} />
      <output>${percent(tile.player[field])}</output>
    </label>`;
}

function Hotkey({ tile }) {
  const assign = (key) => call("set_hotkey", { id: tile.id, key });
  const onKeyDown = (e) => {
    if (e.key === "Tab") return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Backspace" || e.key === "Delete") assign(null);
    else if (e.key.length === 1) assign(tileKey(e));
  };
  return html`
    <div class="field">
      <label for="hotkey">Touche</label>
      <input id="hotkey" class="hotkey" placeholder="Aucune" title="Tapez une lettre ou un chiffre. La même touche avec Maj met en pause." value=${tile.hotkey?.toUpperCase() ?? ""} onKeyDown=${onKeyDown} />
      ${tile.hotkey && html`<${Button} label="Effacer" onClick=${() => assign(null)} />`}
    </div>`;
}

function Midi({ tile, board }) {
  const learn = (id) => () => call("midi_learn", { id });
  const { midiTrigger: trigger } = tile;
  if (board.midiLearning === tile.id) {
    return html`<div class="field"><span>Note MIDI</span><span class="learning">Jouez une note…</span><${Button} label="Annuler" onClick=${learn(null)} /></div>`;
  }
  return html`
    <div class="field">
      <span>Note MIDI</span>
      ${trigger && html`<span>${noteName(trigger.note)}, canal ${trigger.channel}</span>`}
      <${Button} label=${trigger ? "Changer" : "Apprendre"} title="Attend une note du contrôleur (${MOD} + L)" onClick=${learn(tile.id)} />
      ${trigger && html`<${Button} icon="close" title="Effacer la note" aria-label="Effacer la note" onClick=${() => call("clear_midi", { id: tile.id })} />`}
    </div>
    ${board.midiSources === 0 && html`<p class="help">Aucun contrôleur branché.</p>`}`;
}

// Tiles answer by their place in the grid, whatever the number of columns on screen.
function OscAddress({ tile, board }) {
  const { gridPosition: place } = board.set.tiles.find((t) => t.id === tile.id) ?? tile;
  return html`
    <div class="field" title="Adresse OSC de cette tuile quand son set est affiché">
      <span>OSC</span>
      <code>/set/selected/tile/${place.column}/${place.row}/play</code>
    </div>`;
}

function TrimWave({ tile }) {
  const canvas = useRef(null);
  const [peaks, setPeaks] = useState(null);
  const view = useRef(null);
  view.current ??= { viewport: new Viewport(tile.duration), draft: null, selection: null };
  const draw = () => drawWave(canvas.current, { peaks, tile, view: view.current });
  const redraw = useRef(draw);
  redraw.current = draw;
  useLayoutEffect(draw);
  useEffect(() => {
    let shown = true;
    loadWaveform(tile, false).then((loaded) => shown && setPeaks(loaded), () => {});
    handleDrags(canvas.current, { currentTile: () => tileById(tile.id), view: view.current, redraw: () => redraw.current() });
    return () => (shown = false);
  }, []);
  return html`<div class="wave" title="La découpe s’applique au prochain lancement"><canvas ref=${canvas}></canvas></div>`;
}

function Trim({ tile }) {
  if (tile.duration == null) return html`<p class="help">Lecture du son…</p>`;
  const p = tile.player;
  const readouts = [
    ["Début", p.trimStart],
    ["Fin", tile.duration - p.trimEnd],
    ["Fondu d’entrée", p.fadeInTime],
    ["Fondu de sortie", p.fadeOutTime],
    ["Durée du fichier", tile.duration],
  ];
  return html`
    <${TrimWave} tile=${tile} />
    <${Button} kind="btn wide" label="Ouvrir l’éditeur" title="${MOD} + Maj + E" onClick=${() => openEditor(tile.id)} />
    <div class="readouts">${readouts.map(([label, value]) => html`<span>${label}</span><span>${seconds(value)}</span>`)}</div>`;
}

function TileFields({ tile, board }) {
  const edit = (change) => (value) => updateTile(tile.id, (t) => change(t, value));
  const { player } = tile;
  const preset = (label, usesVolumeB) => {
    const on = player.usesVolumeB === usesVolumeB;
    return html`<${Button} label=${label} kind=${on ? "on" : ""} aria-pressed=${on} onClick=${() => updateTile(tile.id, (t) => (t.player.usesVolumeB = usesVolumeB))} />`;
  };
  return html`
    <section>
      <h2>Tuile</h2>
      <${TextField} tile=${tile} label="Titre" field="title" />
      <${TextField} tile=${tile} label="Icône" field="icon" placeholder="Emoji" />
      <label class="field">
        <span>Couleur</span>
        <${Select} options=${Object.entries(COLORS)} value=${tile.color} onChange=${edit((t, v) => (t.color = v))} />
      </label>
      <${TextField} tile=${tile} label="Notes" field="notes" multiline />
    </section>
    <section>
      <h2>Déclencheurs</h2>
      <${Hotkey} tile=${tile} />
      <${Midi} tile=${tile} board=${board} />
      <${OscAddress} tile=${tile} board=${board} />
    </section>
    <section>
      <h2>Lecture</h2>
      <div class="checks">
        <${Check} label="Activée" checked=${tile.isEnabled} onChange=${edit((t, v) => (t.isEnabled = v))} />
        <${Check} label="Boucle" checked=${player.loops} onChange=${edit((t, v) => (t.player.loops = v))} />
        <${Check} label="Favori" checked=${tile.isFavorite} onChange=${edit((t, v) => (t.isFavorite = v))} />
        <${Check} label="Solo" title="Arrête les autres sons" checked=${tile.solo} onChange=${edit((t, v) => (t.solo = v))} />
      </div>
      <${Check} label="Maintenir pour jouer" checked=${tile.holdToPlay} onChange=${edit((t, v) => (t.holdToPlay = v))} />
    </section>
    <section>
      <h2>Volume</h2>
      <div class="field">
        <span>Volume actif</span>
        <div class="segmented">${preset("A", false)}${preset("B", true)}</div>
      </div>
      <${Volume} tile=${tile} label="Volume A" field="volumeA" />
      <${Volume} tile=${tile} label="Volume B" field="volumeB" />
      <${Check} label="Muet" checked=${player.muted} onChange=${edit((t, v) => (t.player.muted = v))} />
    </section>
    <section>
      <h2>Découpe et fondus</h2>
      <${Trim} tile=${tile} />
    </section>
    ${!board.set.smartRules && html`<${Button} kind="btn danger wide" label="Supprimer la tuile" onClick=${() => deleteTile(tile.id)} />`}
  `;
}

export function Inspector({ board }) {
  const tile = board.selected;
  return html`
    <aside id="inspector" class="inspector" aria-label="Tuile sélectionnée">
      ${tile ? html`<${TileFields} key=${tile.id} tile=${tile} board=${board} />` : html`<div class="empty">Sélectionnez une tuile pour la modifier.</div>`}
    </aside>`;
}
