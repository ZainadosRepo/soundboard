// Form rows shared by the inspector, the settings and the set options.

import { html, useLayoutEffect, useRef } from "./vendor/preact.js";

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

export function Button({ label, kind = "btn", onClick, title, disabled }) {
  return html`<button type="button" class=${kind} title=${title} disabled=${disabled} onClick=${onClick}>${label}</button>`;
}

export function Check({ label, checked, onChange }) {
  return html`
    <label class="check">
      <input type="checkbox" checked=${checked} onChange=${(e) => onChange(e.currentTarget.checked)} />
      <span>${label}</span>
    </label>`;
}

export function Select({ options, value, onChange, disabled }) {
  const ref = useLiveValue(value);
  return html`
    <select ref=${ref} disabled=${disabled} onChange=${(e) => onChange(e.currentTarget.value)}>
      ${options.map(([id, label]) => html`<option key=${id} value=${id}>${label}</option>`)}
    </select>`;
}

export function Slider({ value, min, max, step, disabled, onInput, onChange, ...rest }) {
  const ref = useLiveValue(value);
  const listen = (listener) => listener && ((e) => listener(Number(e.currentTarget.value)));
  return html`<input ref=${ref} type="range" min=${min} max=${max} step=${step} disabled=${disabled} onInput=${listen(onInput)} onChange=${listen(onChange)} ...${rest} />`;
}

// Keys typed in a field are not shortcuts.
export const keepKeys = (e) => e.stopPropagation();
