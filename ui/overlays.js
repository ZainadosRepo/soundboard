// Menus, popovers, dialogs and the notices below the board.

import { html, useLayoutEffect, useRef } from "./vendor/preact.js";
import { Button } from "./controls.js";
import { COLORS, classes } from "./labels.js";
import { call, ui, update } from "./store.js";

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

export async function confirmDialog(title, message, action) {
  const answer = await openDialog(html`<h2>${title}</h2><p>${message}</p>`, [
    { label: "Annuler", value: false },
    { label: action, danger: true, primary: true, value: true },
  ]);
  return answer === true;
}

function MenuItem({ item }) {
  const pick = (action) => () => {
    closeMenus();
    action();
  };
  if (item === "sep") return html`<div class="menu-sep"></div>`;
  if (item.colors) {
    return html`
      <div class="swatches">
        ${Object.entries(COLORS).map(
          ([color, name]) => html`<${Button} key=${color} kind=${classes(`swatch-btn color-${color}`, item.colors === color && "on")} title=${name} onClick=${pick(() => item.pick(color))} />`,
        )}
      </div>`;
  }
  return html`
    <button type="button" class=${classes("menu-item", item.danger && "danger")} disabled=${item.disabled} onClick=${pick(item.action)}>
      <span>${item.checked ? "✓ " : ""}${item.label}</span>
      ${item.shortcut && html`<span class="shortcut">${item.shortcut}</span>`}
    </button>`;
}

function Menu({ x, y, items }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const menu = ref.current;
    menu.style.left = `${Math.min(x, window.innerWidth - menu.offsetWidth - MARGIN)}px`;
    menu.style.top = `${Math.min(y, window.innerHeight - menu.offsetHeight - MARGIN)}px`;
  }, [x, y, items]);
  return html`<div id="menu" class="menu" role="menu" ref=${ref}>${items.map((item, i) => html`<${MenuItem} key=${i} item=${item} />`)}</div>`;
}

function Popover({ anchor, content: Content }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const box = anchor.getBoundingClientRect();
    const popover = ref.current;
    popover.style.left = `${Math.max(MARGIN, Math.min(box.left, window.innerWidth - popover.offsetWidth - MARGIN))}px`;
    popover.style.top = `${box.bottom + 6}px`;
  }, [anchor]);
  return html`<div id="popover" class="popover" ref=${ref}><${Content} /></div>`;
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
        ${buttons.map((b) => html`<${Button} key=${b.label} label=${b.label} kind=${classes("btn", b.primary && "primary", b.danger && "danger")} onClick=${() => finish(b.value)} />`)}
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

function ErrorNotice({ message, onDismiss }) {
  return html`
    <div class="notice error" role="alert">
      <p>${message}</p>
      <${Button} label="Fermer" onClick=${onDismiss} />
    </div>`;
}

async function installUpdate() {
  update({ installing: true });
  await call("install_update");
  update({ installing: false });
}

// Errors and the update offer sit below the board: a dialog would take the keys away from a
// running show.
export function Notices() {
  const { board, commandError, installing } = ui;
  return html`
    ${commandError && html`<${ErrorNotice} key="command" message=${commandError} onDismiss=${() => update({ commandError: null })} />`}
    ${board?.error && html`<${ErrorNotice} key="board" message=${board.error} onDismiss=${() => call("dismiss_error")} />`}
    ${board?.availableUpdate &&
    !ui.updateLater &&
    html`
      <div class="notice" key="update">
        <p>Soundboard ${board.availableUpdate} est disponible.</p>
        <${Button} label="Plus tard" disabled=${installing} onClick=${() => update({ updateLater: true })} />
        <${Button} label=${installing ? "Téléchargement…" : "Installer et redémarrer"} disabled=${installing} onClick=${installUpdate} />
      </div>`}
  `;
}
