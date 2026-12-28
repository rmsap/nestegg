import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { defaultPrimaryColor, themeVariables } from "./theme.ts";

const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
const tokens = new Map([...css.matchAll(/--color-([a-z0-9-]+):\s*([^;]+);/g)].map((match) => [match[1], match[2].trim()]));

/** Splits on the commas that are not inside brackets. */
function parts(text) {
  const out = [""];
  let depth = 0;
  for (const char of text) {
    depth += char === "(" ? 1 : char === ")" ? -1 : 0;
    if (char === "," && !depth) out.push("");
    else out[out.length - 1] += char;
  }
  return out.map((part) => part.trim());
}

function rgb(value, dark, theme) {
  if (value === "white") return [255, 255, 255];
  if (value.startsWith("#")) {
    const hex = value.length === 4 ? [...value.slice(1)].map((char) => char + char).join("") : value.slice(1);
    return [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16));
  }
  const [, name, inside] = /^([a-z-]+)\(([\s\S]*)\)$/.exec(value);
  if (name === "var") return rgb(theme[inside], dark, theme);
  if (name === "light-dark") return rgb(parts(inside)[dark ? 1 : 0], dark, theme);
  assert.equal(name, "color-mix");
  const [, first, second] = parts(inside);
  const [, color, percent] = /^([\s\S]*)\s(\d+)%$/.exec(first);
  const a = rgb(color, dark, theme), b = rgb(second, dark, theme), share = Number(percent) / 100;
  return a.map((channel, index) => channel * share + b[index] * (1 - share));
}

function luminance(channels) {
  const [r, g, b] = channels.map((channel) => channel / 255 <= 0.04045 ? channel / 255 / 12.92 : ((channel / 255 + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

test("text tokens read at 4.5 to 1 on the surfaces they sit on, light and dark, for any primary color", () => {
  const pairs = [
    ...["ink", "muted", "primary-text", "positive", "danger", "caution"].flatMap((text) =>
      ["surface", "canvas", "inset"].map((back) => [text, back])),
    ["ink", "accent"], ["ink", "sidebar"], ["warning-text", "surface"], ["on-danger", "danger-fill"], ["on-primary", "primary"],
  ];
  const failures = [];
  for (const primary of [defaultPrimaryColor, "#000000", "#ffffff", "#ff0000", "#0000ff", "#ffff00"]) {
    const theme = themeVariables(primary);
    for (const dark of [false, true]) {
      for (const [text, back] of pairs) {
        const [x, y] = [text, back].map((name) => luminance(rgb(tokens.get(name), dark, theme)));
        const ratio = (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
        if (ratio < 4.5) failures.push(`${primary} ${dark ? "dark" : "light"} ${text} on ${back}: ${ratio.toFixed(2)}`);
      }
    }
  }
  assert.deepEqual(failures, []);
});
