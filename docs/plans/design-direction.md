# Sidenote design direction: soft monochrome (after Grok Bot)

References: `docs/design-references/grok-bot/01–11.png`. Audit findings: the workflow output from 2026-12-17.

Decisions taken: agent marks are color + shape and the only color in the UI; soft radii; accent is ink only; one sans family plus mono for code.

We take the *principles* from Grok Bot, not its assets: no copying its mascot faces, logo or exact screens. Agent marks get our own shapes and glyphs.

## Principles

- Hierarchy comes from gray level and size, not weight: black for what you act on, gray for what you read, light gray for metadata.
- Fills, not borders: groups, bubbles, chips and inputs are gray fills. Hairlines only separate rows inside a group and outline unselected choices.
- One canvas. Whitespace separates list rows, not rules.
- One floating treatment: round icon buttons and popovers get one soft, wide shadow. Sheets and dialogs dim the page instead of casting a shadow.
- Color means "an agent". Red means "danger". Nothing else is colored.
- Sentence case everywhere. No uppercase, no letter-spacing on labels.

## Typography (sans + mono, weights 400 and 500)

- `--type-display` 500 32/38, tracking -0.02em: page hero, empty-state title
- `--type-title` 500 22/28, tracking -0.01em: page and sheet titles
- `--type-headline` 500 16/22: row names, group titles, entry titles in lists
- `--type-body` 400 15/22: UI text and notes (absorbs callout, note and input)
- `--type-small` 400 13/18: previews, descriptions, meta values (absorbs footnote)
- `--type-caption` 400 12/16: timestamps, section labels, hints (absorbs label, data-small and the eyebrow)
- `--type-code` 400 13/20 mono: code only. Times and counts use sans with tabular-nums.
- Prose: `--prose-size` 17px, `--prose-line` 28px, sans. Prose h1/h2 map to title/headline.
- Delete: weights 300 and 600, the serif stack, wordmark tracking, reader-title-compact, prose-h1/h2 tokens, all half-pixel sizes.
- Validator: forbid `font-weight` outside tokens.css (presets own weight).

## Color (OKLCH, mirrored light/dark)

- Light: canvas `oklch(1 0 0)`, fill `oklch(0.965 0 0)`, fill-strong `oklch(0.935 0 0)`, hairline ink at 8%.
- Dark: canvas `oklch(0.17 0 0)`, fill `oklch(0.22 0 0)`, fill-strong `oklch(0.27 0 0)`, hairline white at 10%.
- Ink: text, text-secondary and text-tertiary as solid grays (not alpha), at ≥4.5:1 on fill-strong.
- Accent = ink. On-accent = canvas. Danger: one red per mode, text only plus a faint fill.
- Delete: desk/sheet split, slip, chrome, glass, needs/needs-mark/needs-line/needs-wash, positive*, due-bg/fg, urgent-line, accent-wash, the on-ink tints that are single-use.
- Agent palette in tokens: 11 named colors (ink, brown, red, orange, amber, green, teal, blue, purple, pink, gray) at one L/C per mode, replacing `AGENT_COLORS` in `agents.tsx`. Ink flips with the theme.

## Surfaces, radii and shadow

- Radii: `--radius-sm` 10 (controls, tiles, keys), `--radius-md` 20 (groups, bubbles, cards, choice tiles, popovers), `--radius-lg` 32 (sheets, dialogs, drawers), `--radius-full` (avatars, pills, icon buttons, chips). Delete plate, xl and raw 2–4px radii.
- Shadow: one `--shadow-float` (soft, wide, low opacity) for floating icon buttons, menus and popovers. Delete sheet/sheet-hover/slip/raised/pill/plate; keep thumb.
- Scrim for dialogs and drawers. No backdrop blur anywhere.
- Row state: one leading dot or the title weight for "asking" and "urgent"; no side stripes, washes or glow rings.
- Focus: one 2px ink ring for everything; delete the halo.

## Components

- Button: primary = ink pill, secondary = fill pill, quiet = text only, icon = round, `float` = round with `--shadow-float`. Covers the 42 page-restyled BaseButtons.
- Badge: gray fill pill, secondary text, no border; danger variant changes only the text color.
- Eyebrow: becomes the sentence-case caption label in tertiary gray.
- Input and Textarea: fill, no border; search is a full pill.
- New `Group` pattern: inset grouped rows on a fill at `--radius-md`, caption label above, footnote below, indented hairlines. Settings, PropertyList and the agent form use it.
- ListRow: avatar or agent mark, headline name, caption time on the right, small preview below, no separators. Add a dense variant for the Today/Days/Search feeds.
- New `AgentMark` primitive: shape × color × size, our own shapes (circle, squircle, capsule, triangle, hexagon, drop, cloud, blob). Plus `Avatar` for initials on a fill.
- Menu and Popover: canvas surface, `--radius-md`, `--shadow-float`, icon + label rows.
- Dialog and Drawer: `--radius-lg`, scrim, grabber on drawers, round close button.
- SegmentedControl and choice tiles: selected = fill, unselected = hairline.
- EmptyState: display or title, small text, one action. Used by all 16 empty states.

## Phase 1: Prototype (needs you)

- Use `emil-prototype` on two real screens: the Today feed and an agent's detail/settings.
- Two variants each: "Grok-soft" exactly as specced, and a denser desktop take (smaller type steps, tighter rows).
- You pick a variant and adjust; the numbers above get corrected before any token changes.

## Phase 2: Tokens (Sonnet agents, one change each)

- Typography tokens and the font-weight rule in the validator.
- Color tokens in OKLCH plus the agent palette; contrast check on every text role.
- Radii, shadow, scrim; remove glass and blur.
- Each runs `design-tokens.mjs --check`, `token-docs.mjs`, Storybook tests and `verify`.

## Phase 3: Components (Sonnet agents)

- Button, Badge, Eyebrow, Input, Menu/Popover, Dialog/Drawer, SegmentedControl restyled to the spec, with stories.
- New Group, AgentMark and Avatar, with meta and stories.
- `/ui-review` for you after this phase.

## Phase 4: Adoption sweep (Haiku/Sonnet agents)

- BaseButton → Button, bespoke empty states → EmptyState, feed rows → ListRow, section heads → Section/Group, Eyebrow and Kbd copies.
- Tighten the validator: SegmentedControl in WRAPPED, an allowlist for `unstyled`, Popup meta, a TSX pass for raw colors.
- `verify-web` screenshots of every route in light and dark.

## Phase 5: DESIGN.md

- Rewrite as the system file for this style: principles, the preset list, color roles, surfaces, component rules. Move per-page layout spec to `docs/`.

## Open questions

- Tertiary contrast: Grok's timestamps are ~2:1. Keep every text role at 4.5:1 (my default), or allow 3:1 for timestamps only?
- Desktop density: Grok is a phone app. Is the 15px body and 20px group radius right at desktop width, or do we scale down a step? Phase 1 answers this.
- One canvas: today there is a desk behind a sheet on wide screens. Drop the desk entirely (my default)?

## Decision (2026-12-17)

Grok-soft, decided from the dev-only skin picker on the real app (Today and Agents, light, dark and phone).

- Direction: the spec above as written. Source of truth for exact values: `web/src/proto/skins/grok.css` until Phase 2 ports it into `tokens.css`, then the prototype is deleted.
- Colors in OKLCH: canvas `1` / `0.17`, fill `0.965` / `0.22`, fill-strong `0.935` / `0.27`, popup `1` / `0.24`. Text `0.18` / `0.96`, secondary `0.40` / `0.80`, tertiary `0.46` / `0.72` (contrast still to be measured). Danger `oklch(0.52 0.2 27)` / `oklch(0.74 0.16 25)`. Hairline 8% / 10%, strong 12% / 16%. Scrim 32% / 60%.
- One floating shadow: `0 8px 32px` at 8% (50% dark) plus `0 1px 2px` at 4% (30% dark).
- Radii 10 / 20 / 32 / pill. Type: display 32/38, title 22/28, headline 16/22, body 15/22, small 13/18, caption 12/16, weights 400/500, sans only.
- Rows: no separators, 20px-radius hover/focus card, 4px gaps, a leading dot for asking/urgent.
- Rejected: **Dense desktop** (14px body, 8/14/24 radii, hairlines between rows, flat side pane). It fit about 15% more, but the hairlines brought back the structure this style removes, and it lost the Grok feel. If density becomes a need, add a density preference later rather than a second skin.
- Rejected: **Current**. Too many type styles, weights, surfaces and status tints.
- Open: other pages (Days, Search, Context, Attention, entry reader, settings), dialogs and the urgent modal were not prototyped; they follow from the tokens and components in Phases 2–4.
