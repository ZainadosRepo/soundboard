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
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Backspace" || e.key === "Delete") assign(null);
    else if (e.key.length === 1) assign(tileKey(e));
  };
  return html`
    <div class="field">
      <span>Touche</span>
      <input class="hotkey-input" placeholder="Aucune" value=${tile.hotkey?.toUpperCase() ?? ""} onKeyDown=${onKeyDown} />
      <${Button} label="Effacer" onClick=${() => assign(null)} />
    </div>
    <p class="help">Une lettre ou un chiffre lance cette tuile quand son set est affiché ; Maj la met en pause. Donner la touche à une autre tuile du set la retire à celle-ci.</p>`;
}

function Midi({ tile, board }) {
  const learn = (id) => () => call("midi_learn", { id });
  const { midiSources: sources } = board;
  const connected = sources === 0 ? "Aucune source MIDI connectée." : sources === 1 ? "1 source MIDI connectée." : `${sources} sources MIDI connectées.`;
  return html`
    <div class="field">
      <span>Note</span>
      ${board.midiLearning === tile.id
        ? html`<span class="learning">Jouez une note…</span><${Button} label="Annuler" onClick=${learn(null)} />`
        : html`
            <span>${tile.midiTrigger ? `${noteName(tile.midiTrigger.note)} · canal ${tile.midiTrigger.channel}` : "Aucune"}</span>
            <${Button} label="Apprendre" title="Apprendre (${MOD} + L)" onClick=${learn(tile.id)} />
            ${tile.midiTrigger && html`<${Button} label="Effacer" onClick=${() => call("clear_midi", { id: tile.id })} />`}
          `}
    </div>
    <p class="help">Une note jouée sur un contrôleur lance cette tuile quand son set est affiché ; la vélocité règle son volume. ${connected}</p>`;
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
  return html`<div class="wave"><canvas ref=${canvas}></canvas></div>`;
}

function Trim({ tile }) {
  if (tile.duration == null) return html`<p class="help">Lecture du son…</p>`;
  const p = tile.player;
  const readouts = [
    ["Début", p.trimStart],
    ["Fin", tile.duration - p.trimEnd],
    ["Fondu d’entrée", p.fadeInTime],
    ["Fondu de sortie", p.fadeOutTime],
  ];
  return html`
    <${TrimWave} tile=${tile} />
    <${Button} kind="btn wide" label="Ouvrir l’éditeur complet…" onClick=${() => openEditor(tile.id)} />
    <div class="readouts">${readouts.map(([label, value]) => html`<span>${label}</span><span>${seconds(value)}</span>`)}</div>
    <p class="help">Faites glisser les barres pour découper et les points jaunes pour régler les fondus. Durée du son : ${seconds(tile.duration)}. La découpe et la boucle s’appliquent au prochain lancement.</p>`;
}

function TileFields({ tile, board }) {
  const edit = (change) => (value) => updateTile(tile.id, (t) => change(t, value));
  const playAt = (usesVolumeB) => () => updateTile(tile.id, (t) => (t.player.usesVolumeB = usesVolumeB));
  const { player } = tile;
  return html`
    <h3>Tuile</h3>
    <${TextField} tile=${tile} label="Titre" field="title" />
    <${TextField} tile=${tile} label="Icône" field="icon" placeholder="Emoji" />
    <label class="field">
      <span>Couleur</span>
      <${Select} options=${Object.entries(COLORS)} value=${tile.color} onChange=${edit((t, v) => (t.color = v))} />
    </label>
    <${TextField} tile=${tile} label="Notes" field="notes" multiline />

    <h3>Clavier</h3>
    <${Hotkey} tile=${tile} />

    <h3>MIDI</h3>
    <${Midi} tile=${tile} board=${board} />

    <h3>Lecture</h3>
    <${Check} label="Activée" checked=${tile.isEnabled} onChange=${edit((t, v) => (t.isEnabled = v))} />
    <${Check} label="Boucle" checked=${player.loops} onChange=${edit((t, v) => (t.player.loops = v))} />
    <${Check} label="Favori" checked=${tile.isFavorite} onChange=${edit((t, v) => (t.isFavorite = v))} />
    <${Check} label="Solo" checked=${tile.solo} onChange=${edit((t, v) => (t.solo = v))} />
    <${Check} label="Maintenir pour jouer" checked=${tile.holdToPlay} onChange=${edit((t, v) => (t.holdToPlay = v))} />

    <h3>Volume</h3>
    <div class="field">
      <span>Joue au</span>
      <div class="segmented">
        <${Button} label="Volume A" kind=${player.usesVolumeB ? "" : "on"} onClick=${playAt(false)} />
        <${Button} label="Volume B" kind=${player.usesVolumeB ? "on" : ""} onClick=${playAt(true)} />
      </div>
    </div>
    <${Volume} tile=${tile} label="Volume A" field="volumeA" />
    <${Volume} tile=${tile} label="Volume B" field="volumeB" />
    <${Check} label="Muet" checked=${player.muted} onChange=${edit((t, v) => (t.player.muted = v))} />

    <h3>Découpe et fondus</h3>
    <${Trim} tile=${tile} />
    ${!board.set.smartRules && html`<${Button} kind="btn danger wide" label="Supprimer la tuile…" onClick=${() => deleteTile(tile)} />`}
  `;
}

export function Inspector({ board }) {
  const tile = board.selected;
  return html`
    <aside id="inspector" class="inspector">
      ${tile ? html`<${TileFields} key=${tile.id} tile=${tile} board=${board} />` : html`<div class="empty">Aucune tuile sélectionnée</div>`}
    </aside>`;
}
