#!/usr/bin/env node
// Keeps web/src/styles on the spacing scale defined in tokens.css (DESIGN.md, "Tokens").
//
//   node scripts/design-tokens.mjs --check   # list raw spacing values, exit 1 if any
//   node scripts/design-tokens.mjs --write   # rewrite them to the nearest --space-* token
//
// A spacing declaration (padding, margin, gap, inset, scroll-padding, scroll-margin) may use
// --space-* tokens, other var()s, 0, 1px and 2px (optical nudges), and non-px units. Any
// other px value is raw. --write snaps it to the nearest step; a value halfway between two
// steps rounds up for padding (a control's hit area and inner room) and down for gaps,
// margins and insets (the density between rows). A line ending in /* raw: <why> */ is left
// alone by both modes.
//
// Safe to run again: a rewritten line has no raw values left.
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const stylesDir = path.join(root, "web/src/styles");
const SCALE = [4, 8, 12, 16, 20, 24, 32, 48, 64, 96];
const ALLOWED_PX = new Set([0, 1, 2]);
const PROP = /^(\s*)((?:scroll-)?(?:padding|margin)(?:-[a-z-]+)?|gap|row-gap|column-gap|inset(?:-[a-z-]+)?)(\s*:\s*)([^;{}]+)(;.*)?$/;

const mode = process.argv[2];
if (mode !== "--check" && mode !== "--write") {
  console.error("usage: design-tokens.mjs --check | --write");
  process.exit(2);
}

function snap(px, roundUp) {
  let best = SCALE[0];
  for (const step of SCALE) {
    const d = Math.abs(step - px), bd = Math.abs(best - px);
    if (d < bd || (d === bd && roundUp && step > best)) best = step;
  }
  return best;
}

const findings = [];
for (const file of fs.readdirSync(stylesDir).filter((f) => f.endsWith(".css") && f !== "tokens.css")) {
  const full = path.join(stylesDir, file);
  const lines = fs.readFileSync(full, "utf8").split("\n");
  let changed = false;
  lines.forEach((line, i) => {
    const m = line.match(PROP);
    if (!m || /\/\*\s*raw:/.test(line)) return;
    const [, indent, prop, colon, value, rest = ""] = m;
    const roundUp = /padding/.test(prop);
    const next = value.replace(/(-?)(\d+(?:\.\d+)?)px\b/g, (tok, sign, num) => {
      const px = Number(num);
      if (ALLOWED_PX.has(px)) return tok;
      const step = snap(px, roundUp);
      findings.push({ where: `${file}:${i + 1}`, prop, from: `${sign}${px}px`, to: step, moved: step !== px });
      const v = `var(--space-${step})`;
      return sign ? `calc(-1 * ${v})` : v;
    });
    if (next !== value) {
      lines[i] = indent + prop + colon + next + rest;
      changed = true;
    }
  });
  if (mode === "--write" && changed) fs.writeFileSync(full, lines.join("\n"));
}

if (mode === "--check") {
  for (const f of findings) console.log(`${f.where}  ${f.prop}: ${f.from} → use var(--space-${f.to})`);
  if (findings.length) {
    console.log(`\n${findings.length} raw spacing values. Run: node scripts/design-tokens.mjs --write`);
    process.exit(1);
  }
} else {
  const moved = findings.filter((f) => f.moved);
  for (const f of moved) console.log(`${f.where}  ${f.prop}: ${f.from} → ${f.to}px`);
  console.log(`\n${findings.length} values tokenized, ${moved.length} of them moved to a different size.`);
}
