// The bar above the board: the shown set and what can be done with it.

import { html } from "./vendor/preact.js";
import { Button, Slider } from "./controls.js";
import { classes } from "./labels.js";
import { showPopover } from "./overlays.js";
import { MOD, call, ui } from "./store.js";
import { toggleInspector } from "./actions.js";

const PLAYBACK_MODES = [
  ["stop", "Arrêter"],
  ["cueNext", "Sélectionner le suivant"],
  ["continuous", "Lancer le suivant"],
];

const crossfade = (seconds) => `${seconds.toFixed(1).replace(".", ",")} s`;

function EndOptions() {
  const { set } = ui.board;
  return html`
    <h3>À la fin d’un son</h3>
    ${PLAYBACK_MODES.map(
      ([mode, label]) => html`
        <label class="check" key=${mode}>
          <input type="radio" name="playback-mode" checked=${set.playbackMode === mode} onChange=${() => call("set_playback_mode", { mode })} />
          <span>${label}</span>
        </label>`,
    )}
    <label class="field" title="Le suivant démarre ce temps avant la fin, et au plus tôt à la moitié du son">
      <span>Fondu enchaîné</span>
      <${Slider} value=${set.crossfadeDuration} min="0" max="10" step="0.1" disabled=${set.playbackMode !== "continuous"} onInput=${(seconds) => call("set_crossfade", { seconds })} />
      <output>${crossfade(set.crossfadeDuration)}</output>
    </label>`;
}

export function Toolbar({ board }) {
  const { set } = board;
  const list = set.displayMode === "list";
  const mode = (id, icon, label, on) =>
    html`<${Button} id="mode-${id}" icon=${icon} kind=${on ? "on" : ""} title=${label} aria-label=${label} aria-pressed=${on} onClick=${() => call("set_display_mode", { mode: id })} />`;
  return html`
    <header class="toolbar">
      <h1 id="set-title" title=${set.title}>${set.title}</h1>
      ${list && html`<${Button} id="set-options" icon="next" label="À la fin d’un son" kind="tool" title="À la fin d’un son" onClick=${(e) => showPopover(e.currentTarget, EndOptions)} />`}
      <div class="segmented" role="group" aria-label="Affichage">${mode("grid", "grid", "Grille", !list)}${mode("list", "list", "Liste", list)}</div>
      <${Button} id="add-sounds" icon="add" label="Ajouter des sons" kind="tool" title="Ajouter des sons" disabled=${!!set.smartRules} onClick=${() => call("choose_sounds")} />
      <${Button} id="toggle-inspector" icon="edit" label="Modifier" kind=${classes("tool", ui.inspectorOpen && "on")} title="Modifier la tuile sélectionnée (${MOD} + I)" aria-pressed=${ui.inspectorOpen} onClick=${toggleInspector} />
    </header>`;
}
