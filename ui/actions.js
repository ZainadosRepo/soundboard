// The app menu, and actions shared by menus and shortcuts.

import { editRules } from "./rules.js";
import { openSettings } from "./settings.js";
import { showMenu } from "./overlays.js";
import { MOD, call, ui, update } from "./store.js";

export const transport = (action) => call("transport", { action });
export const master = (action) => call("master_action", { action });

export const toggleInspector = () => update({ inspectorOpen: !ui.inspectorOpen });
export const openInspector = () => update({ inspectorOpen: true });

export async function newSmartSet() {
  const id = await call("add_smart_set");
  if (id) editRules(id);
}

export function appMenu(anchor) {
  const { set, master: volumes } = ui.board;
  const box = anchor.getBoundingClientRect();
  const smart = !!set.smartRules;
  showMenu(box.left, box.bottom + 4, [
    { label: "Nouveau set", shortcut: `${MOD} + Maj + N`, action: () => call("add_set") },
    { label: "Nouveau smart set", shortcut: `${MOD} + Alt + N`, action: newSmartSet },
    { label: "Modifier les règles…", disabled: !smart, action: () => editRules(set.id) },
    "sep",
    { label: "Ajouter des sons…", disabled: smart, action: () => call("choose_sounds") },
    { label: "Importer des sets…", action: () => call("import_sets") },
    { label: "Exporter le set…", action: () => call("export_set", { title: set.title }) },
    "sep",
    { label: "Jouer la sélection", shortcut: `${MOD} + Entrée`, action: () => transport("playSelection") },
    { label: "Réinitialiser la liste", shortcut: `${MOD} + R`, action: () => call("reset_list") },
    { label: `Fondu vers le volume ${volumes.usesVolumeB ? "A" : "B"}`, shortcut: `${MOD} + Maj + D`, action: () => master("toggleAB") },
    "sep",
    { label: "Set précédent", shortcut: `${MOD} + Maj + [`, action: () => call("step_set", { forward: false }) },
    { label: "Set suivant", shortcut: `${MOD} + Maj + ]`, action: () => call("step_set", { forward: true }) },
    "sep",
    { label: "Réglages…", shortcut: `${MOD} + ,`, action: () => openSettings() },
  ]);
}
