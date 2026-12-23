// The settings dialog.

import { html, useLayoutEffect, useState } from "./vendor/preact.js";
import { Button, Check, Select, Slider, keepKeys } from "./controls.js";
import { accelerator } from "./editing.js";
import { classes } from "./labels.js";
import { openDialog } from "./overlays.js";
import { call } from "./store.js";

const { invoke } = window.__TAURI__.core;

// The time the app takes to open an output again.
const OUTPUT_DELAY = 1500;

const LINKS = [
  ["soundboard://play?title=Nom", "Lance la tuile (sans l’arrêter si elle joue)"],
  ["soundboard://stop?title=Nom", "Arrête la tuile"],
  ["soundboard://fade?title=Nom", "Arrête la tuile en fondu"],
  ["…&set=Nom du set", "Cherche la tuile dans ce set seulement"],
  ["soundboard://set?title=Nom", "Affiche le set"],
  ["soundboard://transport/stopAll", "Tout arrêter"],
  ["soundboard://master/volume?value=0.5", "Règle le volume général (0 à 1)"],
];

const ADDRESSES = [
  ["/set/<n>/tile/<colonne>/<ligne>/play", "Lance ou arrête la tuile (0 relâche une tuile « maintenir pour jouer »)"],
  ["…/fade, …/loop, …/mute, …/solo, …/toggleAB", "Fondu de sortie, boucle, muet, solo, volume A/B"],
  ["/set/selected/tile/…", "Le set affiché"],
  ["/master/volume 0…1", "Volume général"],
  ["/master/toggleAB, /master/volumeUp, /master/volumeDown", "Préréglage et pas du volume général"],
  ["/transport/playPauseAll, /transport/stopAll", "Pause générale, tout arrêter"],
  ["/global/bringForward", "Ramène l’app au premier plan"],
];

function Reference({ items }) {
  return html`<div class="links">${items.map(([address, meaning]) => html`<code>${address}</code><span>${meaning}</span>`)}</div>`;
}

// A device that is saved but unplugged stays in the list, so it isn't lost by opening it.
function deviceOptions(none, devices, saved, missing) {
  const options = [["", none], ...devices.map((name) => [name, name])];
  if (saved && !devices.includes(saved)) options.push([saved, `${saved} (${missing})`]);
  return options;
}

function ShortcutRecorder({ initial }) {
  const [shortcut, setShortcut] = useState(initial);
  const [recording, setRecording] = useState(false);
  const [problem, setProblem] = useState("");
  useLayoutEffect(() => {
    if (!recording) return undefined;
    const save = async (next) => {
      try {
        await invoke("set_global_shortcut", { accelerator: next });
        setShortcut(next);
        setProblem("");
        setRecording(false);
      } catch (error) {
        setProblem(String(error));
      }
    };
    const onKey = (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") return setRecording(false);
      if (e.key === "Backspace" || e.key === "Delete") return save(null);
      const result = accelerator(e);
      if (result?.error) return setProblem(result.error);
      return result && save(result.accelerator);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [recording]);
  return html`
    <div class="field">
      <span>Ramener au premier plan</span>
      <${Button} label=${recording ? "Tapez le raccourci…" : (shortcut ?? "Aucun — cliquer pour enregistrer")} onClick=${() => setRecording(true)} />
    </div>
    <p class="help error-text">${problem}</p>`;
}

function General({ settings }) {
  const [links, setLinks] = useState(settings.links);
  const [checkUpdates, setCheckUpdates] = useState(settings.checkUpdates);
  const change = (command, set) => (enabled) => {
    set(enabled);
    call(command, { enabled });
  };
  return html`
    <strong>Raccourci global</strong>
    <${ShortcutRecorder} initial=${settings.globalShortcut} />
    <p class="help">Fonctionne même quand une autre app est au premier plan. Il faut Ctrl, Alt ou la touche Windows/Commande. Pendant l’enregistrement : Échap annule, Retour arrière efface le raccourci.</p>
    <strong>Liens soundboard://</strong>
    <${Check} label="Obéir aux liens" checked=${links} onChange=${change("set_links", setLinks)} />
    <${Reference} items=${LINKS} />
    <p class="help">À lancer depuis un Stream Deck, un script ou un raccourci. Une page web peut aussi en ouvrir un, après confirmation du navigateur. Les noms ignorent majuscules et accents. Toutes les adresses OSC marchent aussi comme liens.</p>
    <strong>Mises à jour</strong>
    <${Check} label="Chercher une nouvelle version au lancement" checked=${checkUpdates} onChange=${change("set_check_updates", setCheckUpdates)} />`;
}

function Audio({ settings }) {
  const [output, setOutput] = useState(settings.outputDevice ?? "");
  const [preview, setPreview] = useState(settings.preview);
  const [volume, setVolume] = useState(Math.round(settings.preview.volume * 100));
  const [status, setStatus] = useState(settings);
  // The output opens again on its own: what it opened is known a little later.
  const readStatus = () =>
    setTimeout(async () => {
      const fresh = await call("settings");
      if (fresh) setStatus(fresh);
    }, OUTPUT_DELAY);
  const changeOutput = async (device) => {
    setOutput(device);
    await call("set_output", { device: device || null });
    readStatus();
  };
  const changePreview = async (changes) => {
    const next = { ...preview, ...changes };
    setPreview(next);
    await call("set_preview", { preview: next });
    readStatus();
  };
  const devices = (saved) => deviceOptions("Sortie du système", settings.outputs, saved, "débranchée");
  return html`
    <strong>Lecture des tuiles</strong>
    <label class="field">
      <span>Sortie</span>
      <${Select} options=${devices(settings.outputDevice)} value=${output} onChange=${changeOutput} />
    </label>
    <p class="help">${status.outputStatus}</p>
    <p class="help">Pour envoyer les sons dans OBS ou Discord sans changer la sortie de tout l’ordinateur, choisir un câble audio virtuel (VB-Cable, Voicemeeter, BlackHole). Changer de sortie arrête les sons en cours. Si la sortie choisie est débranchée, les sons passent par la sortie du système.</p>
    <strong>Pré-écoute</strong>
    <${Check} label="Activer la pré-écoute" checked=${preview.enabled} onChange=${(enabled) => changePreview({ enabled })} />
    <label class="field">
      <span>Sortie</span>
      <${Select} options=${devices(settings.preview.device)} value=${preview.device ?? ""} disabled=${!preview.enabled} onChange=${(device) => changePreview({ device: device || null })} />
    </label>
    <label class="field">
      <span>Volume</span>
      <${Slider} value=${volume} min="0" max="100" disabled=${!preview.enabled} onInput=${setVolume} onChange=${(value) => changePreview({ volume: value / 100 })} />
      <output>${volume} %</output>
    </label>
    <p class="help">${status.previewStatus}</p>
    <p class="help">Écouter un son sur une autre sortie, le casque par exemple, sans qu’il parte en direct : clic droit sur une tuile › Pré-écouter, ou ▶ Écouter dans l’éditeur. Si cette sortie est débranchée, la pré-écoute se tait au lieu de passer ailleurs.</p>`;
}

function Midi({ settings }) {
  const [device, setDevice] = useState(settings.midiOutput ?? "");
  const [velocity, setVelocity] = useState(settings.midiVelocity);
  const [problem, setProblem] = useState("");
  const change = async (name, level) => {
    try {
      await invoke("set_midi_output", { name: name || null, velocity: level });
      setProblem("");
    } catch (error) {
      setProblem(String(error));
    }
  };
  const changeDevice = (name) => {
    setDevice(name);
    change(name, velocity);
  };
  const several = settings.midiSources > 1 ? "s" : "";
  return html`
    <strong>Allumer les pads du contrôleur</strong>
    <label class="field">
      <span>Appareil</span>
      <${Select} options=${deviceOptions("Aucun", settings.midiOutputs, settings.midiOutput, "débranché")} value=${device} onChange=${changeDevice} />
    </label>
    <label class="field">
      <span>Vélocité « allumé »</span>
      <${Slider} value=${velocity} min="1" max="127" disabled=${!device} onInput=${setVelocity} onChange=${(level) => change(device, level)} />
      <output>${velocity}</output>
    </label>
    <p class="help error-text">${problem}</p>
    <p class="help">Quand une tuile associée à une note joue, l’app envoie cette note au contrôleur pour allumer le pad, et l’éteint à l’arrêt. Sur beaucoup de contrôleurs à pads, la vélocité choisit la couleur.</p>
    <p class="help">Entrées : ${settings.midiSources} source${several} MIDI écoutée${several}. Les contrôleurs branchés en cours de route sont pris en compte après quelques secondes.</p>`;
}

const port = (text) => Math.max(0, Math.min(65535, Number.parseInt(text, 10) || 0));

function Osc({ settings }) {
  const [osc, setOsc] = useState(settings.osc);
  const [status, setStatus] = useState(settings.oscStatus);
  const change = async (changes) => {
    const next = { ...osc, ...changes };
    setOsc(next);
    const fresh = await call("set_osc", { osc: next });
    if (fresh != null) setStatus(fresh);
  };
  const toggle = (label, key) => html`<${Check} label=${label} checked=${osc[key]} onChange=${(on) => change({ [key]: on })} />`;
  const field = (label, key, read, numeric) => html`
    <label class="field">
      <span>${label}</span>
      <input value=${osc[key]} inputMode=${numeric ? "numeric" : undefined} onKeyDown=${keepKeys} onChange=${(e) => change({ [key]: read(e.currentTarget.value) })} />
    </label>`;
  return html`
    <strong>Réception</strong>
    ${toggle("Recevoir l’OSC", "inputEnabled")}
    ${toggle("Cette machine seulement", "inputLocalOnly")}
    ${field("Port", "inputPort", port, true)}
    <div class="field"><span>État</span><span>${status}</span></div>
    <p class="help">Pour piloter l’app depuis un téléphone ou une tablette (TouchOSC…), décocher « Cette machine seulement » : tout appareil du même réseau peut alors lancer et arrêter les sons, sans mot de passe. Le pare-feu peut demander l’autorisation.</p>
    <strong>Envoi</strong>
    ${toggle("Envoyer l’état des tuiles", "outputEnabled")}
    ${field("Adresse", "outputHost", (text) => text.trim())}
    ${field("Port", "outputPort", port, true)}
    <p class="help">Envoie …/play 1 quand une tuile démarre et 0 quand elle s’arrête.</p>
    <strong>Adresses</strong>
    <${Reference} items=${ADDRESSES} />`;
}

const TABS = [
  ["general", "Général", General],
  ["audio", "Audio", Audio],
  ["midi", "MIDI", Midi],
  ["osc", "OSC", Osc],
];

function Settings({ settings }) {
  const [shown, show] = useState("general");
  return html`
    <h2>Réglages</h2>
    <div class="tabs">${TABS.map(([id, label]) => html`<${Button} key=${id} label=${label} kind=${classes("btn", id === shown && "on")} onClick=${() => show(id)} />`)}</div>
    ${TABS.map(([id, , Pane]) => html`<div key=${id} hidden=${id !== shown}><${Pane} settings=${settings} /></div>`)}`;
}

export async function openSettings() {
  const settings = await call("settings");
  if (settings) openDialog(html`<${Settings} settings=${settings} />`, [{ label: "Fermer", primary: true, value: true }]);
}
