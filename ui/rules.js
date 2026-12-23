// The rules of a smart set.

import { html, useLayoutEffect, useState } from "./vendor/preact.js";
import { Button, Select, keepKeys } from "./controls.js";
import { COLORS } from "./labels.js";
import { openDialog } from "./overlays.js";
import { call, ui } from "./store.js";

const { invoke } = window.__TAURI__.core;

const KINDS = [["title", "Titre"], ["color", "Couleur"], ["flag", "Indicateur"]];
const COMPARISONS = [["contains", "contient"], ["beginsWith", "commence par"], ["endsWith", "finit par"]];
const FLAGS = [["favorite", "favori"], ["loops", "en boucle"], ["holdToPlay", "maintenir pour jouer"], ["solo", "solo"], ["played", "déjà joué"]];
const NEW_RULES = {
  title: { kind: "title", comparison: "contains", text: "" },
  color: { kind: "color", color: "purple" },
  flag: { kind: "flag", flag: "favorite", value: true },
};

function Rule({ rule, onChange, onRemove }) {
  const edit = (changes) => onChange({ ...rule, ...changes });
  return html`
    <div class="rule">
      <${Select} options=${KINDS} value=${rule.kind} onChange=${(kind) => onChange(NEW_RULES[kind])} />
      ${rule.kind === "title" &&
      html`
        <${Select} options=${COMPARISONS} value=${rule.comparison} onChange=${(comparison) => edit({ comparison })} />
        <input value=${rule.text} onKeyDown=${keepKeys} onInput=${(e) => edit({ text: e.currentTarget.value })} />`}
      ${rule.kind === "color" && html`<${Select} options=${Object.entries(COLORS)} value=${rule.color} onChange=${(color) => edit({ color })} />`}
      ${rule.kind === "flag" &&
      html`
        <${Select} options=${[["true", "est"], ["false", "n’est pas"]]} value=${String(rule.value)} onChange=${(value) => edit({ value: value === "true" })} />
        <${Select} options=${FLAGS} value=${rule.flag} onChange=${(flag) => edit({ flag })} />`}
      <${Button} icon="close" kind="icon-btn" title="Retirer la règle" aria-label="Retirer la règle" onClick=${onRemove} />
    </div>`;
}

const s = (n) => (n > 1 ? "s" : "");

function Rules({ title, initial, onEdit }) {
  const [rules, setRules] = useState(initial);
  const [count, setCount] = useState(0);
  useLayoutEffect(() => {
    let latest = true;
    invoke("count_matching", { rules }).then((n) => latest && setCount(n), () => latest && setCount(0));
    return () => (latest = false);
  }, [rules]);
  const change = (changes) => {
    const next = { ...rules, ...changes };
    setRules(next);
    onEdit(next);
  };
  const setList = (list) => change({ rules: list });
  return html`
    <h2>Règles de « ${title} »</h2>
    <div class="rule">
      <span>Montrer les tuiles qui suivent</span>
      <${Select} options=${[["all", "toutes les règles"], ["any", "au moins une règle"]]} value=${rules.match} onChange=${(match) => change({ match })} />
    </div>
    ${rules.rules.map((rule, i) => html`<${Rule} key=${i} rule=${rule} onChange=${(edited) => setList(rules.rules.map((r, n) => (n === i ? edited : r)))} onRemove=${() => setList(rules.rules.filter((_, n) => n !== i))} />`)}
    <${Button} icon="add" label="Ajouter une règle" onClick=${() => setList([...rules.rules, NEW_RULES.flag])} />
    <p class="help">${count} tuile${s(count)} des sets normaux correspond${count > 1 ? "ent" : ""} à ces règles.</p>`;
}

export async function editRules(setId) {
  const summary = ui.board.sets.find((set) => set.id === setId);
  if (!summary) return;
  if (ui.board.set.id !== setId) await call("select_set", { id: setId });
  let rules = structuredClone(ui.board.set.smartRules ?? { match: "all", rules: [] });
  const ok = await openDialog(html`<${Rules} title=${summary.title} initial=${rules} onEdit=${(edited) => (rules = edited)} />`, [
    { label: "Annuler", value: false },
    { label: "OK", primary: true, value: true },
  ]);
  if (ok) call("set_rules", { id: setId, rules });
}
