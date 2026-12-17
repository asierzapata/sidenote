#!/usr/bin/env node
// Generates the Storybook token pages (web/src/design-system/tokens/*.mdx) from
// web/src/styles/tokens.css, so the CSS stays the single source of truth. The pages are MDX
// so Storybook's docs manifest (what its MCP server and skills hand to coding agents)
// carries every token name, value and description as text.
//
//   node scripts/token-docs.mjs           # write the pages
//   node scripts/token-docs.mjs --check   # exit 1 if they're out of date with tokens.css
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const css = fs.readFileSync(path.join(root, "web/src/styles/tokens.css"), "utf8");
const outDir = path.join(root, "web/src/design-system/tokens");
const check = process.argv[2] === "--check";

// ---- Parse ---------------------------------------------------------------------------

// The tokens are declared once, at the top of the first :root block; the rest of the file
// switches values per theme. Read up to the first nested rule.
const start = css.indexOf(":root {") + ":root {".length;
// A comment on the same line as a token describes that token alone (its role).
const roles = new Map();
const body = css
  .slice(start, css.indexOf("&:has(", start))
  .replace(/(--[a-z0-9-]+)(\s*:[^;\n]+;)[ \t]*\/\*\s*(.*?)\s*\*\//g, (m, name, decl, role) => {
    roles.set(name, role);
    return name + decl;
  });

/** @type {{name: string, value: string, note: string}[]} */
const tokens = [];
let note = "";
for (const chunk of body.split(/(\/\*[\s\S]*?\*\/|--[a-z0-9-]+\s*:[^;]+;|\n\s*\n)/)) {
  if (!chunk || !chunk.trim()) {
    if (/\n\s*\n/.test(chunk ?? "")) note = ""; // a blank line ends a comment's reach
    continue;
  }
  if (chunk.startsWith("/*")) {
    note = chunk.replace(/^\/\*+|\*+\/$/g, "").split("\n").map((l) => l.replace(/^\s*\*\s?/, "").trim()).filter(Boolean).join(" ");
  } else if (chunk.startsWith("--")) {
    const [, name, value] = chunk.match(/^(--[a-z0-9-]+)\s*:\s*([\s\S]+);$/);
    tokens.push({ name, value: value.replace(/\s+/g, " ").trim(), note, role: roles.get(name) ?? "" });
  }
}
const byName = new Map(tokens.map((t) => [t.name, t]));
const resolve = (v) => v.replace(/var\((--[a-z0-9-]+)\)/g, (m, n) => (byName.has(n) ? resolve(byName.get(n).value) : m));
const pick = (re) => tokens.filter((t) => re.test(t.name));

// ---- Render ---------------------------------------------------------------------------

// Text from tokens.css comments goes into MDX prose: escape what MDX would read as JSX.
const md = (s) => s.replace(/[{}<>]/g, (c) => ({ "{": "\\{", "}": "\\}", "<": "&lt;", ">": "&gt;" })[c]);
const js = (s) => JSON.stringify(s);
// Samples sit on an app sheet, in the app's own colors, so they read in light and dark.
const sheet = (inner, style = "") =>
  `<div style={{ background: 'var(--color-surface)', color: 'var(--color-text)', border: '1px solid var(--color-hairline)', padding: 24${style} }}>\n${inner}\n</div>`;
const header = () =>
  `{/* Generated from web/src/styles/tokens.css by scripts/token-docs.mjs. Edit tokens.css, then run: node scripts/token-docs.mjs */}\n\n`;

// Group consecutive tokens that share a comment, in file order.
function groups(list) {
  const out = [];
  for (const t of list) {
    const last = out[out.length - 1];
    if (last && last.note === t.note) last.tokens.push(t);
    else out.push({ note: t.note, tokens: [t] });
  }
  return out;
}

const pages = {};

// Color: each role with its light and dark value, and the job its comment gives it. A
// derived role (a color-mix of other roles) is drawn from those roles' values per theme.
{
  const roles = pick(/^--(color|glass-fill)-/);
  const inTheme = (value, prefix) =>
    value
      .replace(/var\(--[ld]-([a-z-]+)\)/g, (m, n) => byName.get(`--${prefix}-${n}`)?.value ?? m)
      .replace(/var\((--(?:color|glass-fill)-[a-z0-9-]+)\)/g, (m, n) => (byName.has(n) ? inTheme(byName.get(n).value, prefix) : m));
  const items = roles.map((t) => {
    const primitive = t.value.match(/var\((--l-[a-z-]+)\)/)?.[1];
    const subtitle = primitive ? `${primitive} / ${primitive.replace(/^--l-/, "--d-")}` : t.value;
    return `  <ColorItem title=${js(t.name)} subtitle=${js(subtitle)} colors={{ Light: ${js(inTheme(t.value, "l"))}, Dark: ${js(inTheme(t.value, "d"))} }} />`;
  });
  const jobs = roles.map((t) => `| \`${t.name}\` | ${md(t.role || "")} |`);
  pages["Color"] = `${header()}import { Meta, ColorPalette, ColorItem } from '@storybook/addon-docs/blocks'

<Meta title="Tokens/Color" />

# Color

Sidenote is achromatic: ink on paper, with red kept for danger and urgency. Components use the role tokens below (\`--color-*\`); the \`--l-*\` (light) and \`--d-*\` (dark) palette only feeds them, and the theme switches between the two with \`light-dark()\`. Never write a raw color or a \`color-mix()\` in a component: a tint is a derived role in tokens.css. \`scripts/design-tokens.mjs --check\` enforces it.

<ColorPalette>
${items.join("\n")}
</ColorPalette>

## What each role is for

| Role | Job |
| --- | --- |
${jobs.join("\n")}
`;
}

// Spacing: the scale, drawn to size.
{
  const steps = pick(/^--space-/);
  const rows = steps
    .map((t) => `  <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>\n    <code style={{ width: 96 }}>${t.name}</code>\n    <span style={{ width: 48 }}>${t.value}</span>\n    <div style={{ width: 'var(${t.name})', height: 12, background: 'currentColor' }} />\n  </div>`)
    .join("\n");
  const others = pick(/^--(tabbar-clearance|gutter-time|max-content-width|measure-prose)$/);
  pages["Spacing"] = `${header()}import { Meta } from '@storybook/addon-docs/blocks'

<Meta title="Tokens/Spacing" />

# Spacing

${md(steps[0]?.note ?? "")}

${sheet(rows, ", display: 'grid', gap: 8")}

## Layout constants

| Token | Value | Use |
| --- | --- | --- |
${others.map((t) => `| \`${t.name}\` | \`${md(t.value)}\` | ${md(t.note)} |`).join("\n")}
`;
}

// Type: every preset as a sample and a row of its parts.
{
  const presets = pick(/^--type-[a-z-]+-size$/).map((t) => t.name.replace(/-size$/, ""));
  const describe = (p) => {
    const short = byName.get(p)?.value ?? "";
    const [weight] = short.split(" ");
    const family = short.match(/--font-(sans|serif|mono)/)?.[1] ?? "";
    return { weight, family, size: byName.get(`${p}-size`).value, line: byName.get(`${p}-line`).value, tracking: byName.get(`${p}-tracking`)?.value ?? "0" };
  };
  const notes = new Map(presets.map((p) => [p, byName.get(`${p}-size`).note]));
  const intro = notes.get(presets[0]);
  const samples = presets
    .map((p) => {
      const n = notes.get(p) !== intro ? `\n\n${md(notes.get(p))}` : "";
      const upper = "";
      return `### \`${p}\`${n}\n\n${sheet(`  <div style={{ font: 'var(${p})', letterSpacing: 'var(${p}-tracking)'${upper} }}>Decide whether to quarantine the two flaky planner tests</div>`)}`;
    })
    .join("\n\n");
  const table = presets
    .map((p) => {
      const d = describe(p);
      return `| \`${p}\` | ${d.size} | ${d.line} | ${d.weight} | ${d.family} | ${d.tracking} |`;
    })
    .join("\n");
  const reading = pick(/^--(type-(reader|prose|note|wordmark)|prose-|code-inline)/);
  pages["Type"] = `${header()}import { Meta } from '@storybook/addon-docs/blocks'

<Meta title="Tokens/Type" />

# Type

${md(intro)}

Use the whole preset with \`font: var(--type-x)\`, or one part (\`--type-x-size\`, \`-line\`, \`-tracking\`) when a rule only changes that. Weights are 400 and 500.

| Preset | Size | Line | Weight | Family | Tracking |
| --- | --- | --- | --- | --- | --- |
${table}

${samples}

## Reading scale and brand

${md(reading[0]?.note ?? "")}

| Token | Value |
| --- | --- |
${reading.map((t) => `| \`${t.name}\` | \`${md(t.value)}\` |`).join("\n")}

## Families

| Token | Stack |
| --- | --- |
${pick(/^--font-/).map((t) => `| \`${t.name}\` | \`${md(t.value)}\` |`).join("\n")}
`;
}

// Shape and motion: radius, elevation, timing.
{
  const radius = pick(/^--radius-/);
  const shadows = pick(/^--shadow-/).filter((t) => t.value !== "none" && !/-(wide|tight)$/.test(t.name));
  const motion = pick(/^--(motion|ease)-/);
  const box = (style) => `<div style={{ width: 96, height: 64, border: '1px solid var(--color-hairline-strong)', background: 'var(--color-surface)', ${style} }} />`;
  pages["Shape and motion"] = `${header()}import { Meta } from '@storybook/addon-docs/blocks'

<Meta title="Tokens/Shape and motion" />

# Shape and motion

## Radius

${md(radius[0]?.note ?? "")}

${sheet(radius.map((t) => `  <figure style={{ margin: 0 }}>\n    ${box(`borderRadius: 'var(${t.name})'`)}\n    <figcaption><code>${t.name}</code> ${t.value}</figcaption>\n  </figure>`).join("\n"), ", display: 'flex', gap: 24, flexWrap: 'wrap'")}

## Elevation

${md((shadows[0]?.note ?? "").replace(/([^.])$/, "$1."))} Shadows are for floating chrome only (menus, popovers, floating buttons); sheets and dialogs dim the page with the scrim, and rows are flat.

${sheet(shadows.map((t) => `  <figure style={{ margin: 0 }}>\n    ${box(`boxShadow: 'var(${t.name})', borderRadius: 'var(--radius-md)'`)}\n    <figcaption><code>${t.name}</code></figcaption>\n  </figure>`).join("\n"), ", display: 'flex', gap: 32, flexWrap: 'wrap'")}

## Motion

| Token | Value |
| --- | --- |
${motion.map((t) => `| \`${t.name}\` | \`${md(t.value)}\` |`).join("\n")}
`;
}

// Controls and layout: control heights, focus, layers, breakpoints.
{
  const controls = pick(/^--control-/);
  const focusTokens = pick(/^--focus-/);
  const layers = pick(/^--layer-/);
  const bps = pick(/^--bp-/);
  const row = (t) => `| \`${t.name}\` | \`${md(t.value)}\` | ${md(t.role)} |`;
  pages["Controls and layout"] = `${header()}import { Meta } from '@storybook/addon-docs/blocks'

<Meta title="Tokens/Controls and layout" />

# Controls and layout

## Control heights

${md(controls[0]?.note ?? "")}

${sheet(controls.map((t) => `  <figure style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 16 }}>\n    <div style={{ height: 'var(${t.name})', width: 'var(${t.name})', minWidth: 'var(${t.name})', border: '1px solid var(--color-hairline-strong)', borderRadius: 'var(--radius-sm)' }} />\n    <figcaption><code>${t.name}</code> ${t.value}: ${md(t.role)}</figcaption>\n  </figure>`).join("\n"), ", display: 'grid', gap: 12")}

## Focus

${md(focusTokens[0]?.note ?? "")}

${sheet(`  <div style={{ display: 'flex', gap: 32, alignItems: 'center' }}>\n    <button style={{ height: 'var(--control-md)', padding: '0 var(--space-12)', outline: 'var(--focus-ring)', outlineOffset: 'var(--focus-ring-offset)', borderRadius: 'var(--radius-sm)' }}>Focused button</button>\n    <input readOnly value="Focused field" style={{ height: 'var(--control-lg)', padding: '0 var(--space-12)', border: '1px solid var(--color-hairline-strong)', outline: 'var(--focus-ring)', borderRadius: 'var(--radius-sm)' }} />\n  </div>`)}

| Token | Value |
| --- | --- |
${focusTokens.map((t) => `| \`${t.name}\` | \`${md(t.value)}\` |`).join("\n")}

## Layers

${md(layers[0]?.note ?? "")}

| Token | Value | For |
| --- | --- | --- |
${layers.map(row).join("\n")}

## Breakpoints

${md(bps[0]?.note ?? "")}

| Token | Width | Where |
| --- | --- | --- |
${bps.map(row).join("\n")}
`;
}

// ---- Design system overview -------------------------------------------------------------

// The Overview page's component tables come from each component's <Name>.meta.ts, so what an
// agent reads there and what design-tokens.mjs enforces are the same data.
const dsDir = path.join(root, "web/src/design-system");
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? walk(path.join(dir, e.name)) : e.name.endsWith(".meta.ts") ? [path.join(dir, e.name)] : []);
const metas = [];
for (const f of walk(dsDir).sort()) metas.push({ ...(await import(f)).meta, file: path.relative(dsDir, f) });
// MDX: escape outside code spans only, and keep table cells on one row.
const cell = (s) => s.split("`").map((part, i) => (i % 2 ? part : md(part))).join("`").replace(/\|/g, "\\|");
const table = (kind) => {
  const order = ["Button", "SegmentedControl", "Eyebrow", "Field", "Input", "Select", "Menu", "Popover", "Dialog", "AlertDialog", "Drawer", "Switch", "Checkbox", "Kbd", "Badge", "Separator",
    "PageHeader", "ListRow", "EmptyState", "Section", "SplitPane", "PropertyList", "Form", "EdgeOutline"];
  return metas
    .filter((m) => m.kind === kind)
    .sort((a, b) => order.indexOf(a.component) - order.indexOf(b.component))
    .map((m) => `| \`${m.component}\` | ${cell(m.use)} | ${m.whenNotToUse.map((w) => `${cell(w.when)}: use ${cell(w.instead.replace(/^([A-Z])(?=[a-z\s])/, (c) => c.toLowerCase()))}. ${cell(w.why)}`).join("<br />")} |`)
    .join("\n");
};
const overviewFile = path.join(dsDir, "Overview.mdx");
const START = "{/* From each component's .meta.ts by scripts/token-docs.mjs: edit those, then run it. */}";
const END = "{/* End of generated tables. */}";
{
  const current = fs.readFileSync(overviewFile, "utf8");
  const generated = `${START}

## Primitives

| Component | Use it for | Not for |
| --- | --- | --- |
${table("primitive")}

## Patterns

| Component | Use it for | Not for |
| --- | --- | --- |
${table("pattern")}

${END}`;
  const a = current.indexOf(START), b = current.indexOf(END);
  const next = a >= 0 && b >= 0 ? current.slice(0, a) + generated + current.slice(b + END.length) : current;
  if (a < 0 || b < 0) {
    console.log(`${path.relative(root, overviewFile)} has no generated-table markers`);
    if (check) process.exit(1);
  } else if (next !== current) {
    if (check) {
      console.log(`${path.relative(root, overviewFile)} is out of date with the .meta.ts files`);
      process.exitCode = 1;
    } else {
      fs.writeFileSync(overviewFile, next);
      console.log(`wrote ${path.relative(root, overviewFile)}`);
    }
  }
}

// ---- Write or check -------------------------------------------------------------------

let stale = 0;
const fileOf = (title) => path.join(outDir, `${title.replace(/(^| )(\w)/g, (m, s, c) => c.toUpperCase())}.mdx`);
for (const [title, content] of Object.entries(pages)) {
  const file = fileOf(title);
  const current = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
  if (current === content) continue;
  if (check) {
    console.log(`${path.relative(root, file)} is out of date with tokens.css`);
    stale++;
  } else {
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(file, content);
    console.log(`wrote ${path.relative(root, file)}`);
  }
}
if (check && stale) {
  console.log("Run: node scripts/token-docs.mjs");
  process.exit(1);
}
if (check) console.log(`OK: ${Object.keys(pages).length} token pages match tokens.css`);
