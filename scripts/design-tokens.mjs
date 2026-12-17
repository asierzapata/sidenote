#!/usr/bin/env node
// Keeps web/src/styles on the scales defined in tokens.css (DESIGN.md,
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
// is 400 or 500 (`inherit` and `normal` are fine, so a <strong> reset works; 300, 600, 700,
// bold and bolder are findings), and a `font:` shorthand names a preset or the prose scale.
// No text-transform: uppercase, and letter-spacing is 0, normal, inherit or a --type-*-tracking.
// Unitless line heights (`line-height: 1`), relative sizes (em, %) and `inherit` are fine.
// --write picks the preset for each rule from its size, family and case, snaps weights to
// 400 or 500 (300→400, 450→500, 550/600/700/bold→500), drops the serif from headings (titles
// are sans: large titles and titles also take the title weight).
//
// Motion: transition and animation times come from the --motion-* durations (0 stays),
// and easing from the --ease-* curves (`linear` stays). --write snaps a raw time to the
// nearest duration, maps the `ease`/`ease-out` keywords to --ease-out and `ease-in-out` to
// --ease-in-out, and drops the fallback from var(--motion-x, 160ms).
//
// Controls: on a control's rule (its selector names a -btn, -item, -input, -pill… or an
// input element), a height or width from 24 to 46px snaps to a --control-* step, ties up.
// Layers: z-index above 3 is a --layer-*. Focus: the accent outline is var(--focus-ring),
// and any other drawn outline is reported.
// Breakpoints: every width media query, in CSS or TypeScript, is a --bp-* step (min-width:
// the step or step + 1px), and TypeScript reads them from src/lib/breakpoints.ts. --check only.
//
// Design system: web/src/design-system/**/*.css is held to the same scales, and its code
// imports only itself, React, ui-sdk and Storybook. --check only.
//
// Color: outside tokens.css, a color is a --color-* role: no raw colors, palette primitives
// or color-mix(). --write swaps a color-mix() equal to a derived role for that role.
// Components: each design-system component's .meta.ts says what a page class or inline style
// may change on it and which raw elements it replaces; every call site is held to that.
//
// A line ending in /* raw: <why> */ is left alone by both modes. Safe to run again.
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const stylesDir = path.join(root, "web/src/styles");
// The scales come from tokens.css, so adding a step there is all a new token needs.
const tokensCss = fs.readFileSync(path.join(stylesDir, "tokens.css"), "utf8");
const scale = (prefix, unit) =>
  [...tokensCss.matchAll(new RegExp(`--${prefix}-([a-z0-9]+):\\s*([\\d.]+)${unit};`, "g"))].map((m) => [Number(m[2]), m[1]]);

// --check   list findings not in the baseline, exit 1 if any; lower the baseline to what's left
// --ci      the same, but never write the baseline, and fail when it holds fixed findings
// --hook    a Claude Code PostToolUse hook: stdin names the edited file; new findings go to
//           stderr with exit 2, so the agent fixes them in the same turn
// --write   rewrite raw values to their tokens
// --baseline  record every current finding as the baseline (once, when a new check lands)
const mode = process.argv[2];
if (!["--check", "--ci", "--hook", "--write", "--baseline"].includes(mode)) {
  console.error("usage: design-tokens.mjs --check | --ci | --hook | --write | --baseline");
  process.exit(2);
}
let edited = null;
if (mode === "--hook") {
  const input = JSON.parse(fs.readFileSync(0, "utf8") || "{}");
  edited = path.relative(path.join(root, "web/src"), path.resolve(input.tool_input?.file_path ?? ""));
  if (edited.startsWith("..") || !/\.(css|tsx?)$/.test(edited)) process.exit(0);
}

// ---- Spacing ------------------------------------------------------------------------

const SCALE = scale("space", "px").map(([px]) => px);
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
  "large-title": { size: 32, line: 38, weight: 500, family: "sans", title: true, heading: true },
  title: { size: 22, line: 28, weight: 500, family: "sans", title: true, heading: true },
  headline: { size: 16, line: 22, weight: 500, family: "sans", heading: true },
  body: { size: 15, line: 22, weight: 400, family: "sans" },
  input: { size: 15, line: 22, weight: 400, family: "sans" },
  footnote: { size: 13, line: 18, weight: 400, family: "sans" },
  caption: { size: 12, line: 16, weight: 400, family: "sans" },
  label: { size: 12, line: 16, weight: 400, family: "sans" },
  data: { size: 12, line: 16, weight: 400, family: "sans" },
  "data-small": { size: 12, line: 16, weight: 400, family: "sans" },
  code: { size: 13, line: 20, weight: 400, family: "mono" },
};
const WEIGHTS = new Set(["400", "500", "inherit", "normal", "initial", "unset"]);
const snapWeight = (w) => (w === "300" || w === "lighter" || /^[1-3]\d\d$/.test(w) ? "400" : "500");
// A custom property (var(--x)) is held to the same rule once resolved against tokens.css.
const weightOk = (v) => {
  const m = v.match(/^var\((--[a-z0-9-]+)(?:,[^)]*)?\)$/);
  return WEIGHTS.has(v) || (m ? WEIGHTS.has((tokensCss.match(new RegExp(`${m[1]}:\\s*([^;]+);`)) ?? [])[1]?.trim()) : false);
};

function pickPreset(size, family, upper) {
  if (family === "mono") return "code";
  if (upper && size <= 12) return "label";
  if (size >= 28) return "large-title";
  if (size >= 20) return "title";
  if (size >= 16) return "headline";
  if (size >= 14) return "body";
  if (size >= 12.5) return "footnote";
  return "caption";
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
    const badWeight = get("font-weight") && !weightOk(get("font-weight").value);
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

// Uppercase and tracking are not part of the style. A letter-spacing on a rule with no size of
// its own is invisible to type() above, and an uppercase transform is never rewritten, so both
// are checked here for every line type() hasn't already reported.
const TRACKING_OK = /^(0|normal|inherit|initial|unset|var\(--type-[a-z-]+-tracking\))$/;
function bans(file, lines, report, reported) {
  lines.forEach((line, i) => {
    if (line === null || reported.has(i) || /\/\*\s*raw:/.test(line)) return;
    // Every declaration on the line, so a rule written on one line is read too.
    for (const m of line.matchAll(/(?:^|[{;])\s*(font|font-weight|letter-spacing|text-transform)\s*:\s*([^;}]+)/g)) {
      const [, prop, value] = m;
      const v = value.trim();
      if (prop === "text-transform" && v === "uppercase") report(i, "text-transform: uppercase: labels are sentence case (use --type-label or --type-caption)", false);
      else if (prop === "letter-spacing" && !TRACKING_OK.test(v)) report(i, `letter-spacing: ${v}: use 0 or a --type-*-tracking`, false);
      else if (prop === "font-weight" && !weightOk(v)) report(i, `font-weight: ${v}: weights are 400 and 500`, false);
      else if (prop === "font" && /(^|\s)(bold|bolder|lighter|[1-9]00)(\s|$)/.test(v) && !/^var\(/.test(v) && !/(^|\s)(400|500)(\s|$)/.test(v))
        report(i, `font: ${v}: weights are 400 and 500`, false);
    }
  });
}

// ---- Motion -------------------------------------------------------------------------

// Durations by role. A raw time snaps to the nearest; 0 stays.
// The spring is for sliding indicators only; a raw time never snaps to it.
const DURATIONS = scale("motion", "ms").filter(([, name]) => name !== "spring");
const EASINGS = { ease: "out", "ease-out": "out", "ease-in-out": "in-out" };
const MOTION_START = /^\s*(transition|animation)(-[a-z-]+)?\s*:/;

function motion(file, lines, report) {
  let open = false;
  lines.forEach((line, i) => {
    if (line === null) return;
    if (!open && !MOTION_START.test(line)) return;
    open = !line.includes(";") && !line.includes("}");
    if (/\/\*\s*raw:/.test(line)) return;
    const [head, rest] = MOTION_START.test(line) ? [line.match(/^[^:]*:/)[0], line.slice(line.indexOf(":") + 1)] : ["", line];
    let next = rest
      // A token with a fallback carries a second copy of the value: drop it.
      .replace(/var\((--(?:motion|ease)-[a-z-]+),[^()]*(?:\([^()]*\))?[^()]*\)/g, (m, name) => {
        report(i, `${m} → var(${name})`, false);
        return `var(${name})`;
      })
      .replace(/(?<![\w-])(\d*\.?\d+)(ms|s)\b/g, (tok, num, unit) => {
        const ms = unit === "s" ? Number(num) * 1000 : Number(num);
        if (ms === 0) return tok;
        const [step, name] = DURATIONS.reduce((best, d) => (Math.abs(d[0] - ms) < Math.abs(best[0] - ms) ? d : best));
        report(i, `${tok} → var(--motion-${name})${step !== ms ? ` (${step}ms)` : ""}`, step !== ms);
        return `var(--motion-${name})`;
      })
      .replace(/(?<![\w-])(ease-in-out|ease-out|ease-in|ease)(?![\w-])/g, (kw) => {
        const to = EASINGS[kw] ?? "in-out";
        report(i, `${kw} → var(--ease-${to})`, kw !== "ease-out");
        return `var(--ease-${to})`;
      });
    if (next !== rest) lines[i] = head + next;
  });
}

// ---- Controls, focus, layers --------------------------------------------------------

// The innermost selector each line sits in. null lines were removed by an earlier pass.
function selectors(lines) {
  const out = [];
  const stack = [];
  let pending = "";
  for (const line of lines) {
    out.push(stack.at(-1) ?? "");
    if (line === null) continue;
    for (const ch of line.replace(/\/\*.*?\*\//g, "")) {
      if (ch === "{") {
        const sel = pending.trim().replace(/\s+/g, " ");
        stack.push(sel.startsWith("@") ? (stack.at(-1) ?? "") : sel);
        pending = "";
      } else if (ch === "}") {
        stack.pop();
        pending = "";
      } else if (ch === ";") pending = "";
      else pending += ch;
    }
    pending += " ";
  }
  return out;
}

const CONTROLS = scale("control", "px").map(([px]) => px);
const CONTROL_NAMES = Object.fromEntries(scale("control", "px"));
const CONTROL_WORD = /^(btn|button|add|input|select|trigger|item|pill|chip|tab|seg|step|swatch|toggle|filter|tool|link|more|today|textarea)$/;
const SIZE = /^(\s*)(height|min-height|width|min-width|block-size|inline-size)(\s*:\s*)(2[4-9]|3\d|4[0-6])px\s*;(.*)$/;

// A rule is a control when the last compound of any of its selectors names one: a class
// part like `-btn` or `-item`, or an input/select/textarea element.
function isControl(sel) {
  return sel.split(",").some((s) => {
    const subject = s.trim().split(/\s+|>|\+|~/).filter(Boolean).at(-1) ?? "";
    const base = subject.replace(/::?[a-z-]+(\([^)]*\))?|\[[^\]]*\]/g, "");
    if (/^(input|select|textarea|button)\b/.test(base)) return true;
    return base.split(".").filter(Boolean).some((cls) => cls.split("-").some((w) => CONTROL_WORD.test(w)));
  });
}

function controls(file, lines, report) {
  const sels = selectors(lines);
  lines.forEach((line, i) => {
    if (line === null || /\/\*\s*raw:/.test(line)) return;
    const m = line.match(SIZE);
    if (!m || !isControl(sels[i])) return;
    const [, indent, prop, colon, num, rest] = m;
    const px = Number(num);
    // Ties round up: a control never gets a smaller hit area.
    const step = CONTROLS.reduce((best, c) => {
      const d = Math.abs(c - px), bd = Math.abs(best - px);
      return d < bd || (d === bd && c > best) ? c : best;
    });
    report(i, `${sels[i].slice(0, 40)} ${prop}: ${px}px → var(--control-${CONTROL_NAMES[step]})`, step !== px);
    lines[i] = `${indent}${prop}${colon}var(--control-${CONTROL_NAMES[step]});${rest}`;
  });
}

const LAYERS = { 5: "chrome", 10: "chrome", 15: "bar", 20: "bar", 16: "status", 30: "status", 60: "toast" };
const LAYER_STEPS = scale("layer", "");

function layers(file, lines, report) {
  lines.forEach((line, i) => {
    if (line === null || /\/\*\s*raw:/.test(line)) return;
    const m = line.match(/^(\s*z-index\s*:\s*)(-?\d+)\s*;(.*)$/);
    if (!m || Math.abs(Number(m[2])) <= 3) return;
    const n = Number(m[2]);
    const name = LAYERS[n] ?? LAYER_STEPS.reduce((b, s) => (Math.abs(s[0] - n) < Math.abs(b[0] - n) ? s : b))[1];
    const value = LAYER_STEPS.find((s) => s[1] === name)[0];
    report(i, `z-index: ${n} → var(--layer-${name})`, value !== n);
    lines[i] = `${m[1]}var(--layer-${name});${m[3]}`;
  });
}

function focus(file, lines, report) {
  lines.forEach((line, i) => {
    if (line === null || /\/\*\s*raw:/.test(line)) return;
    let next = line
      .replace(/^(\s*outline\s*:\s*)2px solid var\(--color-accent\)/, (m, head) => {
        report(i, "outline: 2px solid accent → var(--focus-ring)", false);
        return `${head}var(--focus-ring)`;
      })
      .replace(/^(\s*outline-offset\s*:\s*)2px\b/, (m, head) => {
        report(i, "outline-offset: 2px → var(--focus-ring-offset)", false);
        return `${head}var(--focus-ring-offset)`;
      });
    if (next !== line) lines[i] = next;
    // Any other drawn outline is a focus style that skips the token.
    else if (/^\s*outline\s*:/.test(line) && !/^\s*outline\s*:\s*(0|none|var\(--focus-ring\))\s*;/.test(line))
      report(i, `${line.trim()} → use var(--focus-ring) or mark /* raw: why */`, true);
  });
}

// ---- Breakpoints ----------------------------------------------------------------------

const BREAKPOINTS = new Map([...tokensCss.matchAll(/--bp-([a-z]+):\s*(\d+)px;/g)].map((m) => [Number(m[2]), m[1]]));
const fitsBreakpoint = (kind, px) => BREAKPOINTS.has(px) || (kind === "min" && BREAKPOINTS.has(px - 1));

function breakpoints(file, lines, report) {
  lines.forEach((line, i) => {
    if (line === null || !/^\s*@media/.test(line) || /\/\*\s*raw:/.test(line)) return;
    for (const m of line.matchAll(/\((max|min)-width:\s*(\d+)px\)/g))
      if (!fitsBreakpoint(m[1], Number(m[2]))) report(i, `@media ${m[0]} is not a --bp-* step`, true);
  });
}

// ---- Color ----------------------------------------------------------------------------

// Every color outside tokens.css is a --color-* role (DESIGN.md, "Color"). The roles and
// their values come from tokens.css itself: a palette primitive (--l-*/--d-*) names the role
// that maps to it, and a color-mix() equal to a derived role's definition is replaced by it.
const COLOR_ROLES = new Map(
  [...tokensCss.matchAll(/^\s*(--(?:color|glass)-[a-z0-9-]+):\s*([^;]+);/gm)].map((m) => [m[1], m[2].trim()]),
);
const ROLE_OF_PRIMITIVE = new Map(
  [...COLOR_ROLES].flatMap(([role, v]) => [...v.matchAll(/var\((--[ld]-[a-z-]+)\)/g)].map((m) => [m[1], role])),
);
const ROLE_OF_MIX = new Map([...COLOR_ROLES].filter(([, v]) => v.startsWith("color-mix(")).map(([role, v]) => [v.replace(/\s+/g, " "), role]));
const RAW_COLOR = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/;

function colors(file, lines, report) {
  lines.forEach((line, i) => {
    if (line === null || /\/\*\s*raw:/.test(line)) return;
    const code = line.replace(/\/\*.*?\*\//g, "");
    let next = code.replace(/color-mix\((?:[^()]|\([^()]*\))*\)/g, (mix) => {
      const role = ROLE_OF_MIX.get(mix.replace(/\s+/g, " "));
      report(i, role ? `${mix} → var(${role})` : `${mix}: a tint with no role. Use a --color-* role, or add one to tokens.css (DESIGN.md, Color)`, !role);
      return role ? `var(${role})` : mix;
    });
    if (RAW_COLOR.test(next))
      report(i, `${next.trim()}: raw color. Use a --color-* role (or a --shadow-* token for a shadow)`, true);
    for (const m of next.matchAll(/var\((--[ld]-[a-z-]+)\)/g))
      report(i, `var(${m[1]}) is a palette primitive: use var(${ROLE_OF_PRIMITIVE.get(m[1]) ?? "the --color-* role for its job"})`, true);
    for (const m of next.matchAll(/var\((--(?:color|glass)-[a-z0-9-]+)/g))
      if (!COLOR_ROLES.has(m[1])) report(i, `var(${m[1]}) is not a token in tokens.css`, true);
    if (next !== code) lines[i] = line.replace(code, next);
  });
}

// ---- Run ----------------------------------------------------------------------------

const findings = [];
{
  const lines = tokensCss.split("\n");
  breakpoints("tokens.css", lines, (i, msg, moved) => findings.push({ where: `tokens.css:${i + 1}`, msg, moved }));
}
const dsDir = path.join(root, "web/src/design-system");
const walkDir = (dir, ext) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walkDir(path.join(dir, e.name), ext) : ext.test(e.name) ? [path.join(dir, e.name)] : []);
const cssFiles = [
  ...fs.readdirSync(stylesDir).filter((f) => f.endsWith(".css") && f !== "tokens.css").map((f) => path.join(stylesDir, f)),
  ...walkDir(dsDir, /\.css$/),
];
for (const full of cssFiles) {
  const file = path.relative(path.join(root, "web/src"), full).replace(/^styles\//, "");
  const before = fs.readFileSync(full, "utf8");
  const lines = before.split("\n");
  const reported = new Set();
  const report = (i, msg, moved) => (reported.add(i), findings.push({ where: `${file}:${i + 1}`, msg, moved }));
  spacing(file, lines, report);
  type(file, lines, report);
  bans(file, lines, report, reported);
  motion(file, lines, report);
  controls(file, lines, report);
  layers(file, lines, report);
  focus(file, lines, report);
  colors(file, lines, report);
  breakpoints(file, lines, report);
  const after = lines.filter((l) => l !== null).join("\n");
  if (mode === "--write" && after !== before) fs.writeFileSync(full, after);
}

// The design system knows nothing about Sidenote: code in web/src/design-system imports
// only itself, React, ui-sdk and Storybook, never the app (lib/, routes/, components/).
{
  const allowed = /^(react|react-dom|react\/.*|@ui-sdk\/.*|storybook\/.*|@storybook\/.*)$/;
  for (const file of walkDir(dsDir, /\.(ts|tsx)$/)) {
    const rel = path.relative(path.join(root, "web/src"), file);
    fs.readFileSync(file, "utf8").split("\n").forEach((line, i) => {
      const m = line.match(/^\s*(?:import|export)\b.*\bfrom\s*['"]([^'"]+)['"]/) ?? line.match(/^\s*import\s*['"]([^'"]+)['"]/) ?? line.match(/^\s*\}\s*from\s*['"]([^'"]+)['"]/);
      if (!m) return;
      const spec = m[1];
      if (spec.startsWith(".")) {
        const target = path.resolve(path.dirname(file), spec);
        const storybookPreview = target === path.join(root, "web/.storybook/preview");
        if (!target.startsWith(dsDir + path.sep) && !storybookPreview)
          findings.push({ where: `${rel}:${i + 1}`, msg: `imports ${spec}: the design system can't depend on the app`, moved: false });
      } else if (!allowed.test(spec))
        findings.push({ where: `${rel}:${i + 1}`, msg: `imports ${spec}: not an allowed dependency of the design system`, moved: false });
    });
  }
}

// Classes the design system replaced. A page that brings one back has copied a primitive
// instead of using it; the message names what to use. Add a class here when you retire it.
const RETIRED = {
  "Button": ["pill", "pill-primary", "pill-quiet", "pill-danger", "pill-small", "icon-btn", "circle-btn",
    "ag-text-btn", "pf-text-btn", "cp-text-btn", "cp-icon-btn", "urgent-text-btn"],
  "SegmentedControl": ["ag-seg", "ag-seg-item", "ag-seg-ind", "sr-seg", "sr-seg-item", "sr-seg-ind",
    "an-seg", "an-seg-item", "an-seg-ind"],
  "Eyebrow": ["ag-eyebrow", "dy-eyebrow", "pf-eyebrow", "lg-side-title", "lg-rail-label", "en-toc-label"],
  "PageHeader": ["lg-bar", "lg-bar-left", "lg-bar-right", "lg-title", "ag-bar-left", "ag-bar-meta",
    "ag-bar-actions", "sr-bar", "sr-bar-left", "sr-bar-meta", "sr-bar-right", "en-bar-left"],
  "ListRow": ["ag-rows", "ag-row", "ag-row-wrap", "ag-row-body", "ag-row-top", "ag-row-name", "ag-row-sub"],
  "EmptyState": ["ag-empty", "sr-empty", "sr-empty-title", "sr-empty-sub"],
  "Field": ["ag-field", "ag-field-label"],
  "Input": ["ag-input"],
  "Select": ["ag-select-trigger", "ag-select-content", "ag-select-item", "ag-select-check", "sr-select-trigger",
    "sr-select-content", "sr-select-item", "sr-select-item-text", "sr-select-count"],
  "Menu": ["en-menu", "en-menu-item", "en-menu-danger", "en-menu-sep"],
  "Dialog": ["ag-alert-dialog", "ag-dialog-title", "ag-dialog-desc", "ag-dialog-actions", "ui-dialog-backdrop",
    "cp-backdrop", "cp-close"],
  "Kbd": ["cp-kbd", "sc-kbd", "lg-kbd"],
  "Badge": ["en-badge", "en-tab-count"],
  "Switch": ["pf-switch", "pf-switch-thumb"],
  "Checkbox": ["lg-check", "lg-check-ind"],
  "Separator": ["lg-sep"],
  "Section": ["lg-side-block", "lg-side-head", "lg-side-sub"],
  "SplitPane": ["ag-split", "ag-list-pane", "ag-inspector", "ag-pane-section", "ag-pane-head", "ag-pane-heading",
    "ag-pane-ident", "ag-pane-title", "ag-pane-lede"],
  "PropertyList": ["ag-kv-list", "ag-kv"],
  "Form": ["ag-form-stack", "ag-pane-actions"],
  "Drawer": ["ag-drawer-backdrop", "ag-drawer-head", "ag-drawer-title", "ag-drawer-body", "pf-margin-backdrop"],
};
// ui-sdk entries the design system wraps: the app imports the wrapper. Field, Input and
// Textarea stay importable for text surfaces with their own look (the capture line, the
// title editor); the form look is ours. Button may be imported for an unstyled button, but
// only as BaseButton, so `Button` always means ours.
const WRAPPED = { select: "Select", menu: "Menu", popover: "Popover", dialog: "Dialog", "alert-dialog": "AlertDialog", drawer: "Drawer", "segmented-control": "SegmentedControl", checkbox: "Checkbox", switch: "Switch", separator: "Separator" };
{
  const src = path.join(root, "web/src");
  const retired = new Map(Object.entries(RETIRED).flatMap(([by, list]) => list.map((c) => [c, by])));
  const classRe = /(?<![\w-])([a-z][a-z0-9]*(?:-[a-z0-9]+)+|pill)(?![\w-])/g;
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? (e.name === "design-system" ? [] : walk(path.join(dir, e.name))) : /\.(tsx?|css)$/.test(e.name) ? [path.join(dir, e.name)] : []);
  for (const file of walk(src)) {
    const rel = path.relative(src, file);
    const css = file.endsWith(".css");
    fs.readFileSync(file, "utf8").split("\n").forEach((line, i) => {
      const where = `${rel}:${i + 1}`;
      const scopes = css
        ? [...line.matchAll(/\.([a-z][\w-]*)/g)].filter(() => !/^\s*[a-z-]+\s*:/.test(line)).map((m) => m[1])
        : [...line.matchAll(/(?:className|triggerClassName|class)=["'`{]([^"'`}]*)/g)].flatMap((m) => [...m[1].matchAll(classRe)].map((c) => c[1]));
      for (const c of new Set(scopes))
        if (retired.has(c)) findings.push({ where, msg: `.${c} is retired: use ${retired.get(c)} from the design system`, moved: false });
      if (css) return;
      const imp = line.match(/import\s*\{([^}]*)\}\s*from\s*['"]@ui-sdk\/react\/([a-z-]+)['"]/);
      if (imp && WRAPPED[imp[2]]) findings.push({ where, msg: `imports @ui-sdk/react/${imp[2]}: use ${WRAPPED[imp[2]]} from the design system`, moved: false });
      if (imp && imp[2] === "button" && /(^|[\s,])Button(\s*[,}]|\s*$)/.test(imp[1]))
        findings.push({ where, msg: "imports ui-sdk's Button as Button: import it as BaseButton, or use the design-system Button", moved: false });
    });
  }
}

// ---- Components -----------------------------------------------------------------------

// What each component allows comes from its <Name>.meta.ts (web/src/design-system/meta.ts
// says how to read one). Three checks hold the app to it:
//   - a page class passed to a part may only set the CSS properties its `restyle` lists
//     (layout by default), and so may an inline style on it;
//   - a raw element a component `replaces` doesn't appear in app code;
//   - an inline style anywhere carries no literal color or time: those are tokens.
const { LAYOUT, MOTION, CONTAINER, UTILITIES } = await import(path.join(dsDir, "meta.ts"));
const METAS = new Map();
for (const f of walkDir(dsDir, /\.meta\.ts$/)) METAS.set(f.replace(/\.meta\.ts$/, ""), { ...(await import(f)).meta, file: path.relative(root, f) });
{
  const src = path.join(root, "web/src");
  const allowed = (meta, part) => {
    const r = meta.restyle ?? {};
    const list = r[part] ?? r["*"] ?? ["layout", "motion"];
    return list.includes("*") ? null : new Set(list.flatMap((p) => ({ layout: LAYOUT, motion: MOTION, container: CONTAINER })[p] ?? [p]));
  };
  const kebab = (k) => k.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());
  const lineAt = (text, idx) => text.slice(0, idx).split("\n").length;
  // The attributes of the JSX tag that starts at `from` (just after its name), up to its `>`.
  const attrsOf = (text, from) => {
    let depth = 0, quote = null;
    for (let i = from; i < text.length; i++) {
      const ch = text[i];
      if (quote) { if (ch === quote && text[i - 1] !== "\\") quote = null; continue; }
      if (ch === "'" || ch === '"' || ch === "`") quote = ch;
      else if (ch === "{") depth++;
      else if (ch === "}") depth--;
      else if (ch === ">" && depth === 0) return text.slice(from, i);
    }
    return "";
  };
  // The tag's own attributes, not those of JSX nested in them (render={<a className=… />}).
  const topAttrs = (attrs) => {
    const out = new Map();
    let i = 0;
    while (i < attrs.length) {
      const m = attrs.slice(i).match(/^[\s/]*([A-Za-z][\w-]*)(=)?/);
      if (!m || !m[1]) { i++; continue; }
      i += m[0].length;
      if (!m[2]) { out.set(m[1], true); continue; }
      const q = attrs[i];
      if (q === '"' || q === "'") {
        const end = attrs.indexOf(q, i + 1);
        out.set(m[1], attrs.slice(i, end + 1));
        i = end + 1;
      } else if (q === "{") {
        let depth = 0, quote = null, j = i;
        for (; j < attrs.length; j++) {
          const ch = attrs[j];
          if (quote) { if (ch === quote && attrs[j - 1] !== "\\") quote = null; continue; }
          if (ch === "'" || ch === '"' || ch === "`") quote = ch;
          else if (ch === "{") depth++;
          else if (ch === "}" && --depth === 0) break;
        }
        out.set(m[1], attrs.slice(i, j + 1));
        i = j + 1;
      }
    }
    return out;
  };
  const words = (value) => [...(value ?? "").matchAll(/(['"`])([^'"`]*)\1/g)].flatMap((m) => m[2].split(/\s+/).filter((w) => /^[a-z][\w-]*$/.test(w)));

  /** class → where a design-system part receives it */
  const uses = new Map();
  // A CSS-only part (Popup) has no call site: its classes stand for it in page rules.
  for (const meta of METAS.values())
    for (const [cls, part] of Object.entries(meta.classes ?? {})) {
      const ok = allowed(meta, part);
      if (ok) uses.set(cls, [{ part, meta, where: `design-system class .${cls}`, ok, names: (meta.restyle?.[part] ?? ["layout", "motion"]).join(", ") }]);
    }
  const tsx = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? (e.name === "design-system" ? [] : tsx(path.join(dir, e.name))) : /\.tsx$/.test(e.name) ? [path.join(dir, e.name)] : []);
  for (const file of tsx(src)) {
    const rel = path.relative(src, file);
    const text = fs.readFileSync(file, "utf8");
    const parts = new Map(); // local name → { part, meta }
    for (const m of text.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]([^'"]*design-system\/[^'"]+)['"]/g)) {
      const meta = METAS.get(path.resolve(path.dirname(file), m[2]));
      if (!meta) continue;
      for (const spec of m[1].split(",").map((s) => s.trim()).filter(Boolean)) {
        const [part, local = part] = spec.replace(/^type\s+/, "").split(/\s+as\s+/);
        parts.set(local, { part, meta });
      }
    }
    for (const m of text.matchAll(/<([A-Z][A-Za-z]*)(?=[\s/>])/g)) {
      const hit = parts.get(m[1]);
      if (!hit) continue;
      const attrs = topAttrs(attrsOf(text, m.index + m[0].length));
      const where = `${rel}:${lineAt(text, m.index)}`;
      if (attrs.has("unstyled")) {
        // `unstyled` drops the shared look, so it is only for the surfaces a meta names.
        const allowedFor = Object.keys(hit.meta.unstyledAllowed ?? {});
        if (!words(attrs.get("className")).some((c) => allowedFor.includes(c)))
          findings.push({
            where,
            msg: `unstyled on ${hit.part}: ${allowedFor.length ? `only for ${allowedFor.map((c) => "." + c).join(", ")}` : "this component allows none"}. Use the shared look, or add the class with a reason to unstyledAllowed in ${hit.meta.file}`,
            moved: false,
            key: `unstyled on ${hit.part}`,
          });
        continue;
      }
      const ok = allowed(hit.meta, hit.part);
      const names = (hit.meta.restyle?.[hit.part] ?? hit.meta.restyle?.["*"] ?? ["layout", "motion"]).join(", ");
      for (const cls of words(attrs.get("className"))) {
        if (UTILITIES.includes(cls) || !ok) continue;
        if (!uses.has(cls)) uses.set(cls, []);
        uses.get(cls).push({ ...hit, where, ok, names });
      }
      const style = attrs.get("style");
      if (style && ok)
        for (const k of style.matchAll(/([A-Za-z]+)\s*:/g))
          if (!ok.has(kebab(k[1])))
            findings.push({ where, msg: `style ${kebab(k[1])} on ${hit.part}: it accepts only ${names}. ${hit.meta.file}`, moved: false, key: `style ${kebab(k[1])} on ${hit.part}` });
    }
    // Raw elements a component replaces.
    for (const meta of METAS.values())
      for (const el of meta.replaces ?? [])
        for (const m of text.matchAll(new RegExp(`<${el}(?=[\\s/>])`, "g")))
          findings.push({ where: `${rel}:${lineAt(text, m.index)}`, msg: `raw <${el}>: use ${meta.component} (${meta.example})`, moved: false });
  }
  // Inline styles anywhere carry values, not literals.
  for (const file of walkDir(src, /\.tsx$/).filter((f) => !f.endsWith(".stories.tsx"))) {
    const rel = path.relative(src, file);
    const text = fs.readFileSync(file, "utf8");
    for (const m of text.matchAll(/style=\{\{([^]*?)\}\}/g)) {
      const body = m[1];
      for (const lit of body.matchAll(/(['"`])([^'"`]*)\1/g)) {
        if (/\/\*\s*raw:/.test(body)) break;
        if (RAW_COLOR.test(lit[2])) findings.push({ where: `${rel}:${lineAt(text, m.index)}`, msg: `inline style color ${lit[2]}: use a --color-* role`, moved: false });
        if (/(?<![\w-])\d*\.?\d+m?s\b/.test(lit[2])) findings.push({ where: `${rel}:${lineAt(text, m.index)}`, msg: `inline style time ${lit[2]}: use a --motion-* duration`, moved: false });
      }
    }
  }
  // Page rules whose subject is a class a part receives may set only what the part allows.
  // Declarations with the selector they sit in and their line, however the rule is laid out.
  const declarations = (css) => {
    const out = [];
    const stack = [];
    let buf = "", line = 1, at = 1;
    for (let i = 0; i < css.length; i++) {
      if (css.startsWith("/*", i)) {
        const end = css.indexOf("*/", i + 2);
        const comment = css.slice(i, end + 2);
        if (/^\/\*\s*raw:/.test(comment) && out.length && out.at(-1).line === line) out.at(-1).raw = true;
        line += comment.split("\n").length - 1;
        i = end + 1;
        continue;
      }
      const ch = css[i];
      if (ch === "{") {
        const sel = buf.trim().replace(/\s+/g, " ");
        stack.push(sel.startsWith("@") ? (stack.at(-1) ?? "") : sel);
        buf = "";
      } else if (ch === ";" || ch === "}") {
        const m = buf.match(/^\s*(-?-?[a-z][a-z0-9-]*)\s*:/);
        if (m && stack.length) out.push({ prop: m[1], selector: stack.at(-1), line: at });
        if (ch === "}") stack.pop();
        buf = "";
      } else {
        if (!buf.trim() && !/\s/.test(ch)) at = line;
        buf += ch;
      }
      if (ch === "\n") line++;
    }
    return out;
  };
  for (const f of fs.readdirSync(stylesDir).filter((f) => f.endsWith(".css") && f !== "tokens.css")) {
    for (const d of declarations(fs.readFileSync(path.join(stylesDir, f), "utf8"))) {
      if (d.raw) continue;
      for (const s of d.selector.split(",")) {
        const subject = s.trim().split(/\s+|>|\+|~/).filter(Boolean).at(-1) ?? "";
        for (const c of subject.matchAll(/\.([a-z][\w-]*)/g)) {
          const u = (uses.get(c[1]) ?? []).find((u) => !u.ok.has(d.prop));
          if (!u) continue;
          findings.push({
            where: `${f}:${d.line}`,
            msg: `.${c[1]} sets ${d.prop} on ${u.part} (${u.where}). A page class may set only ${u.names} on it: use its props (${u.meta.example}) or style a wrapper. ${u.meta.file}`,
            moved: false,
            key: `.${c[1]} { ${d.prop} } on ${u.part}`,
          });
        }
      }
    }
  }
}

// TypeScript reads breakpoints from src/lib/breakpoints.ts, whose widths are --bp-* steps;
// a width query written anywhere else is a copy that can drift.
{
  const src = path.join(root, "web/src");
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : []);
  for (const file of walk(src)) {
    const rel = path.relative(src, file);
    fs.readFileSync(file, "utf8").split("\n").forEach((line, i) => {
      for (const m of line.matchAll(/\((max|min)-width:\s*(\d+)px\)/g)) {
        if (rel !== path.join("lib", "breakpoints.ts"))
          findings.push({ where: `${rel}:${i + 1}`, msg: `${m[0]} → import it from lib/breakpoints.ts`, moved: false });
        else if (!fitsBreakpoint(m[1], Number(m[2])))
          findings.push({ where: `${rel}:${i + 1}`, msg: `${m[0]} is not a --bp-* step`, moved: true });
      }
    });
  }
}

// index.html paints the browser chrome before any CSS loads, so its theme-color metas carry
// their own copy of the canvas colours (--l-theme-color, --d-theme-color). Keep the copy equal.
{
  const tokens = fs.readFileSync(path.join(stylesDir, "tokens.css"), "utf8");
  const htmlFile = path.join(root, "web/index.html");
  let html = fs.readFileSync(htmlFile, "utf8");
  const before = html;
  for (const scheme of ["light", "dark"]) {
    const want = tokens.match(new RegExp(`--${scheme[0]}-theme-color:\\s*([^;]+);`))[1].trim();
    html = html.replace(new RegExp(`(<meta name="theme-color"[^>]*prefers-color-scheme: ${scheme}[^>]*content=")([^"]*)(")`), (m, a, got, b) => {
      if (got.toLowerCase() === want.toLowerCase()) return m;
      findings.push({ where: "index.html", msg: `theme-color (${scheme}): ${got} → ${want} (--${scheme[0]}-theme-color)`, moved: true });
      return a + want + b;
    });
  }
  if (mode === "--write" && html !== before) fs.writeFileSync(htmlFile, html);
}

// The baseline holds the findings that predate a check, keyed by file, rule and the
// offending text (never the line, so an edit above them doesn't make them new), with a count.
// A finding beyond its count is new. It only shrinks: fixing one lowers the count.
const baselineFile = path.join(root, "scripts/design-baseline.json");
const fileOf = (f) => f.where.replace(/:\d+$/, "");
const keyOf = (f) => `${fileOf(f)} | ${f.key ?? f.msg}`;
if (mode === "--write") {
  const moved = findings.filter((f) => f.moved);
  for (const f of moved) console.log(`${f.where}  ${f.msg}`);
  console.log(`\n${findings.length} values tokenized, ${moved.length} of them changed what renders.`);
} else if (mode === "--baseline") {
  const all = {};
  for (const f of findings) all[keyOf(f)] = (all[keyOf(f)] ?? 0) + 1;
  const sorted = Object.fromEntries(Object.entries(all).sort(([a], [b]) => a.localeCompare(b)));
  fs.writeFileSync(baselineFile, JSON.stringify(sorted, null, 2) + "\n");
  console.log(`baseline: ${findings.length} findings in ${Object.keys(sorted).length} entries`);
} else {
  const baseline = fs.existsSync(baselineFile) ? JSON.parse(fs.readFileSync(baselineFile, "utf8")) : {};
  const seen = {};
  const fresh = [];
  for (const f of findings) {
    const k = keyOf(f);
    seen[k] = (seen[k] ?? 0) + 1;
    if (seen[k] > (baseline[k] ?? 0)) fresh.push(f);
  }
  const fixed = Object.keys(baseline).filter((k) => (seen[k] ?? 0) < baseline[k]);
  if (mode === "--hook") {
    if (fresh.length) {
      for (const f of fresh) console.error(`${f.where}  ${f.msg}`);
      console.error(`\n${fresh.length} new design findings (DESIGN.md; the meta file named says what's allowed).`);
      process.exit(2);
    }
    process.exit(0);
  }
  for (const f of fresh) console.log(`${f.where}  ${f.msg}`);
  if (mode === "--ci" && fixed.length) {
    for (const k of fixed) console.log(`baseline: ${k} is fixed (${seen[k] ?? 0} of ${baseline[k]} left)`);
    console.log("\nRun node scripts/design-tokens.mjs --check and commit the smaller scripts/design-baseline.json.");
  }
  if (mode === "--check" && fixed.length) {
    const next = Object.fromEntries(Object.entries(baseline).flatMap(([k, n]) => ((seen[k] ?? 0) > 0 ? [[k, Math.min(n, seen[k])]] : [])));
    fs.writeFileSync(baselineFile, JSON.stringify(next, null, 2) + "\n");
    console.log(`baseline lowered: ${fixed.length} entries fixed`);
  }
  if (fresh.length) {
    const writable = fresh.filter((f) => f.moved !== undefined && /→/.test(f.msg)).length;
    console.log(`\n${fresh.length} new design findings.${writable ? " node scripts/design-tokens.mjs --write fixes the ones marked →." : ""}`);
  }
  if (fresh.length || (mode === "--ci" && fixed.length)) process.exit(1);
}
