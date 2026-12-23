// The bar at the foot of the window: transport and master volume, always at the same place.

import { html } from "./vendor/preact.js";
import { Button, Slider } from "./controls.js";
import { Icon } from "./icons.js";
import { classes, percent } from "./labels.js";
import { MOD, call, ui } from "./store.js";
import { master, transport } from "./actions.js";

function Key({ id, icon, label, shortcut, title, lit, action }) {
  return html`
    <button id=${id} type="button" class=${classes("deck-key", lit && "lit")} title=${title} onClick=${() => transport(action)}>
      <${Icon} name=${icon} /><span>${label}</span><kbd>${shortcut}</kbd>
    </button>`;
}

export function Deck({ board }) {
  const volumes = board.master;
  const change = (changes) => call("set_master", { master: { ...ui.board.master, ...changes } });
  const active = volumes.usesVolumeB ? "volumeB" : "volumeA";
  const preset = (id, label, usesVolumeB) =>
    html`<${Button} id=${id} label=${label} kind=${volumes.usesVolumeB === usesVolumeB ? "on" : ""} aria-pressed=${volumes.usesVolumeB === usesVolumeB} onClick=${() => change({ usesVolumeB })} />`;
  return html`
    <div class="transport" role="group" aria-label="Transport">
      <${Key} id="stop-all" icon="stop" label="Tout arrêter" shortcut="Échap" lit=${board.sounding} action="stopAll" />
      <${Key} id="pause-all" icon="pause" label="Pause" shortcut="Espace" title="Met en pause tout ce qui joue, ou reprend ce qui est en pause" action="pauseAll" />
      <${Key} id="fade-all" icon="fade" label="Fondu" shortcut="-" title="Arrête tout en fondu" action="fadeOutAll" />
    </div>
    <div class="master" role="group" aria-label="Volume général">
      <div class="segmented" title="Deux volumes généraux, ${MOD} + Maj + D pour passer de l’un à l’autre">
        ${preset("master-a", "A", false)}${preset("master-b", "B", true)}
      </div>
      <${Slider} id="master-volume" value=${volumes[active]} min="0" max="1" step="0.01" aria-label="Volume général" title="Volume général (${MOD} + ↑ / ${MOD} + ↓)" onInput=${(value) => change({ [active]: value })} />
      <output id="master-value">${percent(volumes[active])}</output>
      <${Button} id="master-mute" icon=${volumes.muted ? "muted" : "volume"} kind=${classes("icon-btn", volumes.muted && "on")} title="Couper le son" aria-label="Couper le son" aria-pressed=${volumes.muted} onClick=${() => master("mute")} />
    </div>`;
}
