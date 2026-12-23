// The list of sets.

import { html, useEffect, useRef } from "./vendor/preact.js";
import { classes } from "./labels.js";
import { confirmDialog, showMenu } from "./overlays.js";
import { editRules } from "./rules.js";
import { MOD, call, ui, update } from "./store.js";
import { appMenu } from "./actions.js";

async function deleteSet(set) {
  const ok = await confirmDialog(`Supprimer « ${set.title} » ?`, "Ses tuiles et les copies de leurs sons seront supprimées. Cette action est irréversible.", "Supprimer le set");
  if (ok) call("delete_set", { id: set.id });
}

function setMenu(set, x, y) {
  showMenu(x, y, [
    { label: "Renommer", action: () => update({ renaming: set.id }) },
    ...(set.smart ? [{ label: "Modifier les règles…", action: () => editRules(set.id) }] : []),
    "sep",
    { label: "Supprimer…", danger: true, disabled: !ui.board.canDeleteSet, action: () => deleteSet(set) },
  ]);
}

function TitleField({ set }) {
  const ref = useRef(null);
  const done = useRef(false);
  useEffect(() => ref.current.select(), []);
  const finish = (save) => {
    // Removing the field makes it lose the focus, which would save a cancelled title.
    if (done.current) return;
    done.current = true;
    if (save) call("rename_set", { id: set.id, title: ref.current.value });
    update({ renaming: null });
  };
  const onKeyDown = (e) => {
    if (e.key === "Enter") finish(true);
    if (e.key === "Escape") finish(false);
    e.stopPropagation();
  };
  return html`<input ref=${ref} defaultValue=${set.title} onKeyDown=${onKeyDown} onBlur=${() => finish(true)} />`;
}

function SetItem({ set, selected }) {
  const onContextMenu = (e) => {
    e.preventDefault();
    setMenu(set, e.clientX, e.clientY);
  };
  return html`
    <li
      class=${classes("set", selected && "selected")}
      role="option"
      onClick=${() => !selected && call("select_set", { id: set.id })}
      onDblClick=${() => update({ renaming: set.id })}
      onContextMenu=${onContextMenu}
    >
      <span>${set.smart ? "⚙" : "▦"}</span>
      ${ui.renaming === set.id ? html`<${TitleField} set=${set} />` : html`<span class="name">${set.title}</span><span class="count">${set.count}</span>`}
    </li>`;
}

export function Sidebar({ board }) {
  return html`
    <aside class="sidebar">
      <header class="sidebar-head">
        <span>Sets</span>
        <button id="add-set" class="icon-btn" type="button" title="Nouveau set (${MOD} + Maj + N)" aria-label="Nouveau set" onClick=${() => call("add_set")}>+</button>
        <button id="app-menu" class="icon-btn" type="button" title="Plus d’actions" aria-label="Plus d’actions" onClick=${(e) => appMenu(e.currentTarget)}>⋯</button>
      </header>
      <ul id="sets" class="sets" role="listbox" aria-label="Sets">
        ${board.sets.map((set) => html`<${SetItem} key=${set.id} set=${set} selected=${set.id === board.set.id} />`)}
      </ul>
    </aside>`;
}
