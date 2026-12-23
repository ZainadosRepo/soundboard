// Form rows and buttons shared by the parts of the window.

import { html, useLayoutEffect, useRef } from "./vendor/preact.js";
import { Icon } from "./icons.js";

// Follows `value`, except while the field has the focus: an update sent before the last
// keystroke would put the old text back.
export function useLiveValue(value) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const input = ref.current;
    if (input && input !== document.activeElement) input.value = value;
  });
  return ref;
}

export function Button({ label, icon, kind = "btn", ...rest }) {
  return html`<button type="button" class=${kind} ...${rest}>${icon && html`<${Icon} name=${icon} />`}${label && html`<span class="label">${label}</span>`}</button>`;
}

export function Check({ label, ...input }) {
  const onChange = (e) => input.onChange(e.currentTarget.checked);
  return html`<label class="check"><input type="checkbox" ...${input} onChange=${onChange} /><span>${label}</span></label>`;
}

export function Select({ options, value, onChange, disabled }) {
  const ref = useLiveValue(value);
  return html`
    <select ref=${ref} disabled=${disabled} onChange=${(e) => onChange(e.currentTarget.value)}>
      ${options.map(([id, label]) => html`<option key=${id} value=${id}>${label}</option>`)}
    </select>`;
}

// Follows `value` too, except while it is being moved. The focus doesn't tell: it stays after
// the move, and macOS never gives it to a slider.
export function Slider({ value, onInput, onChange, ...rest }) {
  const ref = useRef(null);
  const moving = useRef(false);
  useLayoutEffect(() => {
    if (!moving.current) ref.current.value = value;
  });
  const move = () => (moving.current = true);
  const stop = () => (moving.current = false);
  const listen = (listener) => listener && ((e) => listener(Number(e.currentTarget.value)));
  return html`
    <input ref=${ref} type="range" ...${rest} onInput=${listen(onInput)} onChange=${listen(onChange)}
      onPointerDown=${move} onPointerUp=${stop} onPointerCancel=${stop} onKeyDown=${move} onKeyUp=${stop} onBlur=${stop} />`;
}

// Keys act on the item of a list that has the focus. When something else moves the selection
// (the next sound of a list, a shortcut, a controller), the focus goes along.
export function useSelectionFocus(selected) {
  const ref = useRef(null);
  const moves = useRef(0);
  useLayoutEffect(() => {
    const { activeElement } = document;
    // Answers to quick arrow keys come late: following them would take the focus back.
    if (moves.current || !activeElement.matches("[role=option]") || !ref.current?.contains(activeElement)) return;
    ref.current.querySelector("[aria-selected=true]")?.focus();
  }, [selected]);
  const moving = async (answer) => {
    moves.current++;
    await answer;
    moves.current--;
  };
  return { ref, moving };
}

// Keys typed in a field are not shortcuts.
export const keepKeys = (e) => e.stopPropagation();
