// The bar above the board: the shown set, the master volume and the transport.

import { html } from "./vendor/preact.js";
import { Slider } from "./controls.js";
import { classes, percent } from "./labels.js";
import { showPopover } from "./overlays.js";
import { MOD, call, ui } from "./store.js";
import { master, toggleInspector, transport } from "./actions.js";

const PLAYBACK_MODES = [
  ["stop", "Arrêter"],
  ["cueNext", "Sélectionner le son suivant"],
  ["continuous", "Lancer le son suivant"],
];

const crossfade = (seconds) => `${seconds.toFixed(1).replace(".", ",")} s`;

function SetOptions() {
  const { set } = ui.board;
  return html`
    <div>
      <strong>À la fin d’un son</strong>
      ${PLAYBACK_MODES.map(
        ([mode, label]) => html`
          <label class="check" key=${mode}>
            <input type="radio" name="playback-mode" checked=${set.playbackMode === mode} onChange=${() => call("set_playback_mode", { mode })} />
            <span>${label}</span>
          </label>`,
      )}
      <label class="field">
        <span>Fondu enchaîné</span>
        <${Slider} value=${set.crossfadeDuration} min="0" max="10" step="0.1" disabled=${set.playbackMode !== "continuous"} onInput=${(seconds) => call("set_crossfade", { seconds })} />
        <output>${crossfade(set.crossfadeDuration)}</output>
      </label>
      <p class="help">S’applique en mode liste. Le son suivant démarre ce temps avant la fin du son en cours (au plus la moitié de sa durée) et les deux se fondent l’un dans l’autre.</p>
    </div>`;
}

function MasterVolume({ volumes }) {
  const change = (changes) => call("set_master", { master: { ...ui.board.master, ...changes } });
  const active = volumes.usesVolumeB ? "volumeB" : "volumeA";
  return html`
    <div class="master" role="group" aria-label="Volume général">
      <div class="segmented" title="Préréglage du volume général (${MOD} + Maj + D pour basculer)">
        <button id="master-a" type="button" class=${volumes.usesVolumeB ? "" : "on"} onClick=${() => change({ usesVolumeB: false })}>A</button>
        <button id="master-b" type="button" class=${volumes.usesVolumeB ? "on" : ""} onClick=${() => change({ usesVolumeB: true })}>B</button>
      </div>
      <${Slider} id="master-volume" value=${volumes[active]} min="0" max="1" step="0.01" aria-label="Volume général" title="Volume général (${MOD} + ↑ / ${MOD} + ↓)" onInput=${(value) => change({ [active]: value })} />
      <output id="master-value">${percent(volumes[active])}</output>
      <button id="master-mute" class=${classes("icon-btn", volumes.muted && "on")} type="button" title="Tout couper" aria-label="Tout couper" onClick=${() => master("mute")}>${volumes.muted ? "🔇" : "🔊"}</button>
    </div>`;
}

export function Toolbar({ board }) {
  const list = board.set.displayMode === "list";
  const show = (mode) => () => call("set_display_mode", { mode });
  return html`
    <header class="toolbar">
      <h1 id="set-title" class="set-title">${board.set.title}</h1>
      <div class="segmented" role="group" aria-label="Affichage">
        <button id="mode-grid" type="button" title="Grille" class=${list ? "" : "on"} onClick=${show("grid")}>▦</button>
        <button id="mode-list" type="button" title="Liste" class=${list ? "on" : ""} onClick=${show("list")}>☰</button>
      </div>
      <button id="set-options" class="tool" type="button" title="Ce qui se passe à la fin d’un son, en mode liste" onClick=${(e) => showPopover(e.currentTarget, SetOptions)}>Options</button>
      <button id="add-sounds" class="tool" type="button" title="Ajouter des sons au set" disabled=${!!board.set.smartRules} onClick=${() => call("choose_sounds")}>+ Sons</button>
      <${MasterVolume} volumes=${board.master} />
      <button id="fade-all" class="icon-btn" type="button" title="Fondu de sortie général (-)" aria-label="Fondu de sortie général" onClick=${() => transport("fadeOutAll")}>◢</button>
      <button id="pause-all" class="icon-btn" type="button" title="Met en pause tout ce qui joue, ou reprend ce qui est en pause (Espace)" aria-label="Tout mettre en pause" onClick=${() => transport("pauseAll")}>⏸</button>
      <button id="stop-all" class="icon-btn" type="button" title="Tout arrêter (Échap)" aria-label="Tout arrêter" onClick=${() => transport("stopAll")}>⏹</button>
      <button id="toggle-inspector" class=${classes("icon-btn", ui.inspectorOpen && "on")} type="button" title="Inspecteur (${MOD} + I)" aria-label="Inspecteur" onClick=${toggleInspector}>ⓘ</button>
    </header>`;
}
