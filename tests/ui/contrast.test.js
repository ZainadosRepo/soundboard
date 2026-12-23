import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { COLORS } from "../../ui/labels.js";

const css = readFileSync(new URL("../../ui/styles.css", import.meta.url), "utf8");
const vars = Object.fromEntries([...css.matchAll(/--([\w-]+): (#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]));

// WCAG 2 contrast ratio of two #rrggbb colours.
function ratio(a, b) {
  const luminance = (hex) => {
    const [r, g, blue] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * blue;
  };
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

const readable = (text, background, name) => {
  const value = ratio(text, background);
  assert.ok(value >= 4.5, `${name}: ${value.toFixed(2)}`);
};

test("tile titles are readable on every tile colour", () => {
  for (const color of Object.keys(COLORS)) {
    const [, tile, text] = css.match(new RegExp(`\\.color-${color} \\{ --tile: var\\(--([\\w-]+)\\); --on-tile: ([^;]+);`));
    readable(text === "#fff" ? "#ffffff" : vars[text.match(/--([\w-]+)/)[1]], vars[tile], color);
  }
});

test("text is readable on every surface", () => {
  for (const text of ["text", "muted", "signal", "danger"]) {
    for (const surface of ["bg", "panel", "control", "raised"]) readable(vars[text], vars[surface], `${text} on ${surface}`);
  }
  for (const surface of ["paper", "signal", "danger"]) readable(vars.ink, vars[surface], `ink on ${surface}`);
});
