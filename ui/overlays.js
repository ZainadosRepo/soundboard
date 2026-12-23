// Menus, popovers, dialogs and the notices below the board.

import { html, useLayoutEffect, useRef } from "./vendor/preact.js";
import { moveFocus } from "./arrows.js";
import { Button } from "./controls.js";
import { Icon } from "./icons.js";
import { COLORS, classes } from "./labels.js";
import { MOD, call, ui, update } from "./store.js";

const MARGIN = 8;
let dialogs = 0;

export function closeMenus() {
  if (ui.menu || ui.popover) update({ menu: null, popover: null });
}

// Items: { label, action, shortcut, checked, disabled, danger }, "sep" or { colors, pick }.
export function showMenu(x, y, items) {
  update({ menu: { x, y, items }, popover: null });
}

export function showPopover(anchor, content) {
  update({ popover: { anchor, content }, menu: null });
}

// Resolves with the `value` of the button chosen, or undefined when the dialog is dismissed.
export function openDialog(content, buttons) {
  return new Promise((resolve) => update({ dialog: { id: ++dialogs, content, buttons, resolve } }));
}

const clamp = (position, size, room) => `${Math.max(MARGIN, Math.min(position, room - size - MARGIN))}px`;

// Takes the focus while it is open and gives it back, unless what was chosen moved it.
function useFloating(x, y) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const node = ref.current;
    node.style.left = clamp(x, node.offsetWidth, window.innerWidth);
    node.style.top = clamp(y, node.offsetHeight, window.innerHeight);
  }, [x, y]);
  useLayoutEffect(() => {
    const before = document.activeElement;
    ref.current.focus({ preventScroll: true });
    return () => {
      if (ref.current?.contains(document.activeElement)) before?.focus?.({ preventScroll: true });
    };
  }, []);
  return ref;
}

function MenuItem({ item }) {
  const pick = (action) => () => {
    closeMenus();
    action();
  };
  if (item === "sep") return html`<div class="menu-sep" role="separator"></div>`;
  if (item.colors) {
    return html`
      <div class="swatches" role="group" aria-label="Couleur">
        ${Object.entries(COLORS).map(
          ([color, name]) => html`
            <button key=${color} type="button" role="menuitemradio" tabindex="-1" class="swatch-btn color-${color}" aria-checked=${item.colors === color} title=${name} aria-label=${name} onClick=${pick(() => item.pick(color))}>
              ${item.colors === color && html`<${Icon} name="check" size="12" />`}
            </button>`,
        )}
      </div>`;
  }
  const checkable = item.checked !== undefined;
  return html`
    <button type="button" role=${checkable ? "menuitemcheckbox" : "menuitem"} aria-checked=${checkable ? item.checked : undefined} tabindex="-1" class=${classes("menu-item", item.danger && "danger")} disabled=${item.disabled} onClick=${pick(item.action)}>
      <span class="menu-check">${item.checked && html`<${Icon} name="check" size="12" />`}</span>
      <span class="label">${item.label}</span>
      ${item.shortcut && html`<kbd>${item.shortcut}</kbd>`}
    </button>`;
}

function Menu({ x, y, items }) {
  const ref = useFloating(x, y);
  const onKeyDown = (e) => {
    const list = [...ref.current.querySelectorAll("button:not(:disabled)")];
    if (e.key === "Tab") {
      e.preventDefault();
      closeMenus();
    } else if (ref.current === document.activeElement && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      list.at(e.key === "ArrowDown" ? 0 : -1).focus();
    } else {
      moveFocus(e, list);
    }
  };
  return html`<div id="menu" class="menu" role="menu" tabindex="-1" ref=${ref} onKeyDown=${onKeyDown}>${items.map((item, i) => html`<${MenuItem} key=${i} item=${item} />`)}</div>`;
}

function Popover({ anchor, content: Content }) {
  const box = anchor.getBoundingClientRect();
  const ref = useFloating(box.left, box.bottom + 6);
  return html`<div id="popover" class="popover" tabindex="-1" ref=${ref}><${Content} /></div>`;
}

function Dialog({ content, buttons, resolve }) {
  const ref = useRef(null);
  useLayoutEffect(() => ref.current.showModal(), []);
  const finish = (value) => {
    resolve(value);
    // Closing gives the focus back; the close event it sends comes once this dialog is gone.
    if (ref.current?.open) ref.current.close();
    if (ui.dialog?.resolve === resolve) update({ dialog: null });
  };
  return html`
    <dialog id="dialog" class="dialog" ref=${ref} onClose=${() => finish(undefined)}>
      <div class="dialog-body">${content}</div>
      <div class="dialog-foot">
        ${buttons.map((b) => html`<${Button} key=${b.label} label=${b.label} kind=${classes("btn", b.primary && "primary")} onClick=${() => finish(b.value)} />`)}
      </div>
    </dialog>`;
}

export function Overlays() {
  return html`
    ${ui.dialog && html`<${Dialog} key=${ui.dialog.id} ...${ui.dialog} />`}
    ${ui.menu && html`<${Menu} key="menu" ...${ui.menu} />`}
    ${ui.popover && html`<${Popover} key="popover" ...${ui.popover} />`}
  `;
}

function Notice({ message, error, onDismiss, disabled, children }) {
  return html`
    <div class=${classes("notice", error && "error")} role=${error ? "alert" : "status"}>
      <p>${message}</p>
      ${children}
      <${Button} icon="close" kind="icon-btn" title="Fermer" aria-label="Fermer" disabled=${disabled} onClick=${onDismiss} />
    </div>`;
}

async function installUpdate() {
  update({ installing: true });
  await call("install_update");
  update({ installing: false });
}

// Below the board rather than in a dialog, which would take the keys away from a running show.
export function Notices({ board }) {
  const { commandError, installing } = ui;
  return html`
    ${commandError && html`<${Notice} key="command" error message=${commandError} onDismiss=${() => update({ commandError: null })} />`}
    ${board.error && html`<${Notice} key="board" error message=${board.error} onDismiss=${() => call("dismiss_error")} />`}
    ${board.undo &&
    html`
      <${Notice} key="undo" message="${board.undo}." onDismiss=${() => call("dismiss_undo")}>
        <${Button} label="Rétablir" title="Rétablir (${MOD} + Z)" onClick=${() => call("undo_delete")} />
      <//>`}
    ${board.availableUpdate &&
    !ui.updateLater &&
    html`
      <${Notice} key="update" message="Soundboard ${board.availableUpdate} est disponible." disabled=${installing} onDismiss=${() => update({ updateLater: true })}>
        <${Button} label=${installing ? "Téléchargement…" : "Installer et redémarrer"} disabled=${installing} onClick=${installUpdate} />
      <//>`}
  `;
}
