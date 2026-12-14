#!/usr/bin/env node
// Keeps web/src/styles on the spacing and type scales defined in tokens.css (DESIGN.md,
// "Tokens").
//
//   node scripts/design-tokens.mjs --check   # list raw values, exit 1 if any
//   node scripts/design-tokens.mjs --write   # rewrite them to the nearest token
//
// Spacing: padding, margin, gap, inset, scroll-padding and scroll-margin use --space-*
// tokens, other var()s, 0, 1px or 2px (optical nudges), or non-px units. --write snaps a raw
// px value to the nearest step; a tie rounds up for padding (a control's hit area and inner
// room) and down for gaps, margins and insets (the density between rows).
//
// Type: font-size, line-height and letter-spacing come from a --type-* preset, font-weight
// is 300, 400, 500 or 600, and a `font:` shorthand names a preset or the prose scale.
// Unitless line heights (`line-height: 1`), relative sizes (em, %) and `inherit` are fine.
// --write picks the preset for each rule from its size, family and case, snaps odd weights
// up (450→500, 550→600, 700→600), drops the serif from headings (titles are light sans:
// large titles and titles also take the light weight), and keeps the label tracking on
// uppercase text.
//
// A line ending in /* raw: <why> */ is left alone by both modes. Safe to run again.
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const stylesDir = path.join(root, "web/src/styles");

const mode = process.argv[2];
if (mode !== "--check" && mode !== "--write") {
  console.error("usage: design-tokens.mjs --check | --write");
  process.exit(2);
}

// ---- Spacing ------------------------------------------------------------------------

const SCALE = [4, 8, 12, 16, 20, 24, 32, 48, 64, 96];
const ALLOWED_PX = new Set([0, 1, 2]);
const SPACING = /^(\s*)((?:scroll-)?(?:padding|margin)(?:-[a-z-]+)?|gap|row-gap|column-gap|inset(?:-[a-z-]+)?)(\s*:\s*)([^;{}]+)(;.*)?$/;

function snapSpace(px, roundUp) {
  let best = SCALE[0];
  for (const step of SCALE) {
    const d = Math.abs(step - px), bd = Math.abs(best - px);
    if (d < bd || (d === bd && roundUp && step > best)) best = step;
  }
  return best;
}

function spacing(file, lines, report) {
  lines.forEach((line, i) => {
    const m = line.match(SPACING);
    if (!m || /\/\*\s*raw:/.test(line)) return;
    const [, indent, prop, colon, value, rest = ""] = m;
    const roundUp = /padding/.test(prop);
    const next = value.replace(/(-?)(\d+(?:\.\d+)?)px\b/g, (tok, sign, num) => {
      const px = Number(num);
      if (ALLOWED_PX.has(px)) return tok;
      const step = snapSpace(px, roundUp);
      report(i, `${prop}: ${sign}${px}px → var(--space-${step})`, step !== px);
      const v = `var(--space-${step})`;
      return sign ? `calc(-1 * ${v})` : v;
    });
    if (next !== value) lines[i] = indent + prop + colon + next + rest;
  });
}

// ---- Type ---------------------------------------------------------------------------

// The presets in tokens.css, with what --write needs to choose between them.
const PRESETS = {
  "large-title": { size: 34, line: 40, weight: 300, family: "sans", title: true, heading: true },
  title: { size: 24, line: 30, weight: 300, family: "sans", title: true, heading: true },
  headline: { size: 17, line: 22, weight: 500, family: "sans", heading: true },
  body: { size: 15, line: 22, weight: 400, family: "sans" },
  input: { size: 16, line: 22, weight: 400, family: "sans" },
  callout: { size: 14.5, line: 21, weight: 400, family: "sans" },
  footnote: { size: 13, line: 18, weight: 400, family: "sans" },
  caption: { size: 12, line: 16, weight: 400, family: "sans" },
  label: { size: 10.5, line: 14, weight: 500, family: "sans" },
  data: { size: 12, line: 16, weight: 500, family: "mono" },
  "data-small": { size: 11, line: 14, weight: 500, family: "mono" },
  code: { size: 13.5, line: 21, weight: 400, family: "mono" },
};
const WEIGHTS = new Set(["300", "400", "500", "600"]);
const snapWeight = (w) => (w === "450" ? "500" : w === "550" || w === "700" ? "600" : w);

function pickPreset(size, family, upper) {
  if (family === "mono") return size >= 13 ? "code" : size >= 11.5 ? "data" : "data-small";
  if (upper && size <= 11.5) return "label";
  if (size >= 28) return "large-title";
  if (size >= 20) return "title";
  if (size >= 17) return "headline";
  if (size === 16) return "input";
  if (size >= 15) return "body";
  if (size >= 14) return "callout";
  if (size >= 12.5) return "footnote";
  if (size >= 11.5) return "caption";
  return "label";
}

const familyOf = (v) =>
  /--font-mono|monospace/.test(v) ? "mono" : /--font-serif|(^|[^-])serif/.test(v) ? "serif" : /--font-sans|sans-serif|system-ui/.test(v) ? "sans" : null;
const DECL = /^(\s*)(font|font-size|line-height|letter-spacing|font-weight|font-family|font-style|text-transform)(\s*:\s*)([^;{}]+?)\s*;(.*)$/;
const RAW_PX = /\d(?:\.\d+)?px/;
// `font: [italic] [weight] <size>px[/<line>] <family>`
const SHORTHAND = /^(italic\s+)?(\d{3}\s+)?([\d.]+)px(?:\s*\/\s*([\d.]+px|[\d.]+))?\s+(.+)$/;

function type(file, lines, report) {
  const stack = [];
  lines.forEach((line, i) => {
    if (line.includes("{")) stack.push([]);
    const m = line.match(DECL);
    if (m && stack.length && !/\/\*\s*raw:/.test(line)) stack[stack.length - 1].push({ i, prop: m[2], value: m[4].trim(), indent: m[1] });
    if (line.includes("}")) rule(stack.pop() ?? []);
  });

  function rule(decls) {
    const get = (p) => decls.find((d) => d.prop === p);
    const font = get("font");
    const short = font && font.value.match(SHORTHAND);
    const sizeDecl = get("font-size");
    const sizePx = sizeDecl && /^[\d.]+px$/.test(sizeDecl.value) ? parseFloat(sizeDecl.value) : short ? parseFloat(short[3]) : null;
    const rawLine = get("line-height") && /px$/.test(get("line-height").value);
    const rawTrack = get("letter-spacing") && !/^(0|normal|inherit|var\(.*\))$/.test(get("letter-spacing").value);
    const badWeight = get("font-weight") && !WEIGHTS.has(get("font-weight").value) && /^\d+$/.test(get("font-weight").value);
    if (sizePx == null && !rawLine && !rawTrack && !badWeight) return;

    const familyDecl = get("font-family");
    const family = familyOf(familyDecl?.value ?? "") ?? (short ? familyOf(short[5]) : null);
    const upper = get("text-transform")?.value === "uppercase";
    const italic = !!short?.[1] || get("font-style")?.value === "italic";
    // A rule that sets no size of its own: take the preset its line height belongs to.
    let preset = sizePx != null ? pickPreset(sizePx, family, upper) : null;
    if (!preset && rawLine) {
      const lh = parseFloat(get("line-height").value);
      preset = Object.entries(PRESETS).filter(([, p]) => (family === "mono") === (p.family === "mono")).sort((a, b) => Math.abs(a[1].line - lh) - Math.abs(b[1].line - lh))[0][0];
    }
    const p = preset && PRESETS[preset];
    const where = (d) => d.i;

    if (badWeight) {
      const d = get("font-weight");
      const w = snapWeight(d.value);
      report(where(d), `font-weight: ${d.value} → ${w}`, true);
      lines[d.i] = `${d.indent}font-weight: ${w};`;
    }
    if (!p) return;

    if (short) {
      // A full shorthand becomes the preset, plus whatever the rule set apart from it.
      const extra = [];
      const w = short[2]?.trim();
      if (w && !p.title && snapWeight(w) !== String(p.weight)) extra.push(`font-weight: ${snapWeight(w)};`);
      if (italic && !get("font-style")) extra.push("font-style: italic;");
      if (family === "serif" && !p.heading && !familyDecl) extra.push("font-family: var(--font-serif);");
      if (short[4] && !/px$/.test(short[4]) && !get("line-height")) extra.push(`line-height: ${short[4]};`);
      const was = `${short[2] ?? ""}${short[3]}px/${short[4] ?? "-"} ${family ?? ""}`.trim();
      report(font.i, `font: ${was} → var(--type-${preset})${extra.length ? " + " + extra.join(" ") : ""}`, true);
      lines[font.i] = [`${font.indent}font: var(--type-${preset});`, ...extra.map((e) => font.indent + e)].join("\n");
      if (p.title && get("font-weight")) {
        report(get("font-weight").i, `font-weight dropped (titles are ${p.weight})`, true);
        lines[get("font-weight").i] = null;
      }
    } else if (sizeDecl && sizePx != null) {
      report(sizeDecl.i, `font-size: ${sizePx}px → var(--type-${preset}-size)${sizePx !== p.size ? ` (${p.size}px)` : ""}`, sizePx !== p.size);
      lines[sizeDecl.i] = `${sizeDecl.indent}font-size: var(--type-${preset}-size);`;
    }
    if (rawLine) {
      const d = get("line-height");
      report(d.i, `line-height: ${d.value} → var(--type-${preset}-line)${parseFloat(d.value) !== p.line ? ` (${p.line}px)` : ""}`, parseFloat(d.value) !== p.line);
      lines[d.i] = `${d.indent}line-height: var(--type-${preset}-line);`;
    }
    if (rawTrack) {
      const d = get("letter-spacing");
      const track = upper ? "label" : preset;
      report(d.i, `letter-spacing: ${d.value} → var(--type-${track}-tracking)`, true);
      lines[d.i] = `${d.indent}letter-spacing: var(--type-${track}-tracking);`;
    }
    if (p.heading && family === "serif" && familyDecl) {
      report(familyDecl.i, `font-family: serif dropped (titles are sans)`, true);
      lines[familyDecl.i] = null;
    }
  }
}

// ---- Run ----------------------------------------------------------------------------

const findings = [];
for (const file of fs.readdirSync(stylesDir).filter((f) => f.endsWith(".css") && f !== "tokens.css")) {
  const full = path.join(stylesDir, file);
  const before = fs.readFileSync(full, "utf8");
  const lines = before.split("\n");
  const report = (i, msg, moved) => findings.push({ where: `${file}:${i + 1}`, msg, moved });
  spacing(file, lines, report);
  type(file, lines, report);
  const after = lines.filter((l) => l !== null).join("\n");
  if (mode === "--write" && after !== before) fs.writeFileSync(full, after);
}

if (mode === "--check") {
  for (const f of findings) console.log(`${f.where}  ${f.msg}`);
  if (findings.length) {
    console.log(`\n${findings.length} raw spacing or type values. Run: node scripts/design-tokens.mjs --write`);
    process.exit(1);
  }
} else {
  const moved = findings.filter((f) => f.moved);
  for (const f of moved) console.log(`${f.where}  ${f.msg}`);
  console.log(`\n${findings.length} values tokenized, ${moved.length} of them changed what renders.`);
}
