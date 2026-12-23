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
      <${Button} label=${recording ? "Tapez le raccourci…" : (shortcut ?? "Enregistrer un raccourci…")} onClick=${() => setRecording(true)} />
    </div>
    ${recording && html`<p class="help">Avec Ctrl, Alt ou la touche Windows/Commande. Échap annule, Retour arrière efface.</p>`}
    ${problem && html`<p class="help error-text">${problem}</p>`}`;
}

function General({ settings }) {
  const [links, setLinks] = useState(settings.links);
  const [checkUpdates, setCheckUpdates] = useState(settings.checkUpdates);
  const change = (command, set) => (enabled) => {
    set(enabled);
    call(command, { enabled });
  };
  return html`
    <h3>Raccourci global</h3>
    <${ShortcutRecorder} initial=${settings.globalShortcut} />
    <h3>Liens soundboard://</h3>
    <${Check} label="Obéir aux liens" checked=${links} onChange=${change("set_links", setLinks)} />
    <p class="help">Depuis un Stream Deck, un script, ou une page web après confirmation du navigateur.</p>
    <${Reference} items=${LINKS} />
    <h3>Mises à jour</h3>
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
    <h3>Lecture des tuiles</h3>
    <label class="field">
      <span>Sortie</span>
      <${Select} options=${devices(settings.outputDevice)} value=${output} onChange=${changeOutput} />
    </label>
    <p class="help">${status.outputStatus}</p>
    <p class="help">Changer de sortie arrête les sons en cours.</p>
    <h3>Pré-écoute</h3>
    <${Check} label="Écouter les sons au casque avant de les lancer" checked=${preview.enabled} onChange=${(enabled) => changePreview({ enabled })} />
    <label class="field">
      <span>Sortie</span>
      <${Select} options=${devices(settings.preview.device)} value=${preview.device ?? ""} disabled=${!preview.enabled} onChange=${(device) => changePreview({ device: device || null })} />
    </label>
    <label class="field">
      <span>Volume</span>
      <${Slider} value=${volume} min="0" max="100" disabled=${!preview.enabled} onInput=${setVolume} onChange=${(value) => changePreview({ volume: value / 100 })} />
      <output>${volume} %</output>
    </label>
    <p class="help">${status.previewStatus}</p>`;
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
  const sources = settings.midiSources === 0 ? "Aucun contrôleur" : `${settings.midiSources} contrôleur${settings.midiSources > 1 ? "s" : ""}`;
  return html`
    <h3>Pads du contrôleur</h3>
    <label class="field">
      <span>Appareil</span>
      <${Select} options=${deviceOptions("Aucun", settings.midiOutputs, settings.midiOutput, "débranché")} value=${device} onChange=${changeDevice} />
    </label>
    <label class="field" title="Sur beaucoup de contrôleurs, elle choisit la couleur du pad">
      <span>Vélocité</span>
      <${Slider} value=${velocity} min="1" max="127" disabled=${!device} onInput=${setVelocity} onChange=${(level) => change(device, level)} />
      <output>${velocity}</output>
    </label>
    ${problem && html`<p class="help error-text">${problem}</p>`}
    <p class="help">Un pad s’allume tant que sa tuile joue. ${sources} en entrée.</p>`;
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
    <h3>Réception</h3>
    ${toggle("Recevoir l’OSC", "inputEnabled")}
    ${toggle("Cette machine seulement", "inputLocalOnly")}
    ${!osc.inputLocalOnly && html`<p class="help warning">Tout appareil du réseau peut lancer et arrêter les sons, sans mot de passe.</p>`}
    ${field("Port", "inputPort", port, true)}
    <div class="field"><span>État</span><span>${status}</span></div>
    <h3>Envoi</h3>
    ${toggle("Envoyer l’état des tuiles (…/play 1 ou 0)", "outputEnabled")}
    ${field("Adresse", "outputHost", (text) => text.trim())}
    ${field("Port", "outputPort", port, true)}
    <h3>Adresses</h3>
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
    <div class="tabs" role="tablist">
      ${TABS.map(([id, label]) => html`<${Button} key=${id} label=${label} kind=${classes("tab", id === shown && "on")} role="tab" aria-selected=${id === shown} onClick=${() => show(id)} />`)}
    </div>
    ${TABS.map(([id, , Pane]) => html`<div key=${id} role="tabpanel" hidden=${id !== shown}><${Pane} settings=${settings} /></div>`)}`;
}

export async function openSettings() {
  const settings = await call("settings");
  if (settings) openDialog(html`<${Settings} settings=${settings} />`, [{ label: "Fermer", primary: true, value: true }]);
}
