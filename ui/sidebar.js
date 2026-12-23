// The list of sets.

import { html, useEffect, useLayoutEffect, useRef } from "./vendor/preact.js";
import { leave, moveFocus } from "./arrows.js";
import { Button, useSelectionFocus } from "./controls.js";
import { Icon } from "./icons.js";
import { classes } from "./labels.js";
import { showMenu } from "./overlays.js";
import { editRules } from "./rules.js";
import { appMenu } from "./actions.js";
import { DELETE, MOD, call, isDelete, ui, update } from "./store.js";

function setMenu(set, x, y) {
  showMenu(x, y, [
    { label: "Renommer", shortcut: "F2", action: () => update({ renaming: set.id }) },
    ...(set.smart ? [{ label: "Modifier les règles…", action: () => editRules(set.id) }] : []),
    "sep",
    { label: "Supprimer", shortcut: DELETE, danger: true, disabled: !ui.board.canDeleteSet, action: () => call("delete_set", { id: set.id }) },
  ]);
}

function TitleField({ set }) {
  const ref = useRef(null);
  const done = useRef(false);
  useLayoutEffect(() => {
    ref.current.focus();
    ref.current.select();
  }, []);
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
  return html`<input ref=${ref} aria-label="Nom du set" defaultValue=${set.title} onKeyDown=${onKeyDown} onBlur=${() => finish(true)} />`;
}

function SetItem({ set, selected }) {
  const ref = useRef(null);
  const renaming = ui.renaming === set.id;
  const wasRenaming = useRef(false);
  useEffect(() => {
    if (wasRenaming.current && !renaming && document.activeElement === document.body) ref.current.focus();
    wasRenaming.current = renaming;
  }, [renaming]);
  const onContextMenu = (e) => {
    e.preventDefault();
    setMenu(set, e.clientX, e.clientY);
  };
  const onMore = (e) => {
    e.stopPropagation();
    const box = e.currentTarget.getBoundingClientRect();
    setMenu(set, box.left, box.bottom + 4);
  };
  return html`
    <li
      ref=${ref}
      class=${classes("set", selected && "selected")}
      role="option"
      aria-selected=${selected}
      tabindex=${selected ? 0 : -1}
      data-set=${set.id}
      onClick=${() => !selected && call("select_set", { id: set.id })}
      onDblClick=${() => update({ renaming: set.id })}
      onContextMenu=${onContextMenu}
    >
      ${renaming
        ? html`<${TitleField} set=${set} />`
        : html`
            <span class="name" title=${set.title}>${set.title}</span>
            ${set.smart && html`<${Icon} name="rules" size="12" />`}
            <${Button} icon="more" kind="more" title="Renommer, supprimer…" tabindex="-1" aria-hidden="true" onClick=${onMore} />
            <span class="count">${set.count}</span>
          `}
    </li>`;
}

export function Sidebar({ board }) {
  const { ref, moving } = useSelectionFocus(board.set.id);
  const onKeyDown = (e) => {
    const id = e.target.dataset?.set;
    if (!id) return;
    if (e.key === "F2") update({ renaming: id });
    if (isDelete(e)) {
      if (e.repeat || !board.canDeleteSet) return;
      leave(e.target);
      call("delete_set", { id });
    }
    const reached = moveFocus(e, [...e.currentTarget.children]);
    if (reached && reached !== e.target) moving(call("select_set", { id: reached.dataset.set }));
  };
  return html`
    <aside class="sidebar">
      <header class="sidebar-head">
        <h2>Sets</h2>
        <${Button} id="add-set" icon="add" kind="icon-btn" title="Nouveau set (${MOD} + Maj + N)" aria-label="Nouveau set" onClick=${() => call("add_set")} />
        <${Button} id="app-menu" icon="more" kind="icon-btn" title="Menu" aria-label="Menu" aria-haspopup="menu" onClick=${(e) => appMenu(e.currentTarget)} />
      </header>
      <ul id="sets" ref=${ref} class="sets" role="listbox" aria-label="Sets" onKeyDown=${onKeyDown}>
        ${board.sets.map((set) => html`<${SetItem} key=${set.id} set=${set} selected=${set.id === board.set.id} />`)}
      </ul>
    </aside>`;
}
