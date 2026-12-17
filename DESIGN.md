# Sidenote Design Rules

Project-level design taste rules for `web/`, distilled from design reviews.

## Tokens

- **Spacing (padding, margin, gap, inset) uses the 4px-grid `--space-*` tokens in `web/src/styles/tokens.css` (`--space-4` … `--space-96`); only `0`, `1px` and `2px` may be written raw, as optical nudges. Room under phone content for the tab bar is `--tabbar-clearance`, never a hand-tuned bottom padding. A deliberate exception ends its line with `/* raw: <why> */`.**
  Why: values drifted to 40 distinct sizes and the phone tab-bar clearance to four different values (104–120px); a closed scale is what keeps agents and people consistent. Check: `node scripts/design-tokens.mjs --check` (in `scripts/verify.sh`); `--write` snaps raw values (ties: padding up, gaps and margins down).
  <!-- 2026-12-14: "i would prefer steps multiple of 4" -->

- **UI text uses the `--type-*` presets in `tokens.css` — large-title, title, headline, body, input, callout, footnote, caption, label, data, data-small, code — as `font: var(--type-x)` or, for a rule that changes one part, `--type-x-size` / `-line` / `-tracking`. Weights are 300, 400, 500 or 600. Reading text (entry prose, margin notes, the Attention notes) uses the prose scale (`--prose-size`/`--prose-line`) and the serif; titles and headings are sans, and titles are light (300). Uppercase text takes `--type-label-tracking`.**
  Why: about 60 ad-hoc size/line/weight combinations (12 vs 12.5 vs 13px, four label trackings, serif titles on some pages and light sans on others) collapse to presets an agent can pick by role. Check: `node scripts/design-tokens.mjs --check`.
  <!-- 2026-12-14: title voice "i think its okay" (one voice, light sans) -->

- **Color is a `--color-*` role from `tokens.css`, picked by its job: each role's comment there (and Storybook's **Tokens/Color** page) says what it is for and where it goes. Never a raw color, a palette primitive (`--l-*`, `--d-*`) or your own `color-mix()` outside `tokens.css`: a tint is a derived role (`--color-fill-hover` for a row under the pointer, `--color-needs-wash` for an asking row, `--color-on-ink-*` on an ink plate). A new tint gets a role there, with its job. Shadows are `--shadow-*` tokens.**
  Why: 44 hand-mixed tints (2.5%, 4%, 5%, 6%, 10%, 12% of ink, each picked on the spot) made the same hover look different from page to page, and 25 roles with no stated job left agents picking by how a color looks. Check: `node scripts/design-tokens.mjs --check`.
  <!-- 2026-12-17: "fix all of them" (design system review: name the colors) -->

- **Transitions and animations take their times from the `--motion-*` durations — `press` 120ms (press feedback), `fast` 150ms (hover, color, opacity), `base` 200ms (things that move or appear), `slow` 280ms (sheets and drawers), plus `toast` 400ms and `flash` 900ms — and their curves from `--ease-out` (the default), `--ease-in-out` (moving on screen) or `--ease-drawer`; an indicator that slides between choices takes `--motion-spring` with `--ease-spring` (a critically damped spring, so a pick mid-slide retargets smoothly); never a raw time or the bare `ease` keyword. Motion a finger drives (a drag, a flick) uses Motion's springs, so release velocity carries into the landing.**
  Why: twelve hand-picked durations (140, 150, 160, 180…) and the browser's `ease` next to the app's own curve made the same kind of motion feel different from page to page. Check: `node scripts/design-tokens.mjs --check`.
  <!-- 2026-12-14: "Yes, motion + fix" -->

- **A control's height (and an icon button's width) is a `--control-*` step: `xs` 24, `sm` 28, `md` 32, `lg` 40, `touch` 44. Focus is `var(--focus-ring)` on `:focus-visible`, or an accent border plus `var(--focus-halo)` on a text field. Anything above the page stacks on a `--layer-*` (`chrome`, `bar`, `status`, `toast`); stacking inside one component stays a small number. Width media queries use the `--bp-*` widths, and TypeScript imports them from `src/lib/breakpoints.ts`.**
  Why: thirteen control heights between 24 and 46px, eleven z-index values and the 820px phone query copied into eight TypeScript files drifted apart one fix at a time. Check: `node scripts/design-tokens.mjs --check`.
  <!-- 2026-12-14: "Lets now work on the control sizes, focus ring, layers and breakpoints" -->

- **Anything that doesn't know what Sidenote does lives in `web/src/design-system/`: primitives (one job, like Button) and patterns (shapes that repeat, like a list row). It imports only itself, React, ui-sdk and Storybook. Its styles sit in the `design-system` cascade layer, so a page stylesheet adjusts a component without fighting specificity. Use the design-system component instead of a page class (`<Button variant="quiet" size="sm">`, not `.pill.pill-quiet`); a ui-sdk part that should look like one takes `render={<Button … />}`.**
  Why: the same button, segmented control and eyebrow were restyled page by page under different prefixes. Keeping the domain out makes the system something a new app could take whole. Check: `node scripts/design-tokens.mjs --check` (imports).
  Today it holds primitives `Button`, `SegmentedControl`, `Eyebrow`, `Field`, `Input`/`Textarea`, `Select`, `Menu`, `Popover`, `Dialog`, `AlertDialog`, `Drawer`, `Switch`, `Checkbox`, `Kbd`, `Badge` and `Separator`, and patterns `PageHeader`, `ListRow`, `EmptyState`, `Section`, `SplitPane` (with `PaneHeader`), `PropertyList` and `Form`. Storybook's **Design system/Overview** page says what each is for and not for; read it before building UI. A component used as the `render` of a ui-sdk part keeps that part's element: `<PopoverTitle render={<Eyebrow render={<h2 />} />}>`. The default focus ring and bare-element defaults sit in the `reset` layer, below the design system, so a component can replace them.
  <!-- 2026-12-14: "The key is adding to the design system everything that does not know what the app does." -->

- **Each design-system component has a `<Name>.meta.ts` beside it (shape in `web/src/design-system/meta.ts`): what it is for, when not to use it (with why and what instead), one correct call, and what a page class or inline style may change on it. By default that is layout and motion only (where it sits and how it enters); panels whose content is the caller's (`PopoverContent`, `DialogContent`, `DrawerContent`, `MenuContent`, `SelectContent`) also take their size and inner layout. To change how a component looks, use its props, add a variant to the component, or style a wrapper; never restyle it from a page class.**
  Why: every component passed `className` through, and 124 page rules redraw a component's surface (popover backgrounds, button padding, title type), which no check saw. Check: `node scripts/design-tokens.mjs --check` holds every call site to the meta files; `scripts/design-baseline.json` lists the restyles that predate the rule, and a fix lowers it. The Overview tables are generated from the meta files (`node scripts/token-docs.mjs`). Claude Code runs the check after every edit (`.claude/settings.json`), and CI runs `--ci` on every pull request.
  <!-- 2026-12-17: "fix all of them" (design system review: verifiable styles) -->

- **A shape becomes a design-system pattern the third time a page copies it; a control becomes a primitive the second time a page restyles it. When one moves in, its page classes go into `RETIRED` in `scripts/design-tokens.mjs` (and the ui-sdk entry it wraps into `WRAPPED`), so neither comes back.**
  Why: promoting on the first copy guesses at an API; waiting longer lets copies drift (seven keyboard-key looks, three split panes). The lists make the check, not memory, keep the old classes out. Check: `node scripts/design-tokens.mjs --check`. The Search filter toolbar has one copy, so it is still a page class.
  <!-- 2026-12-15: "add the things that keep the system consistent" -->

- **Every design-system component has stories, and every story is a test: it runs in a real browser in light and dark (`npm run test-stories`, part of `scripts/verify.sh`), must pass axe with no violations, and on macOS must match its screenshot in `web/.storybook/screenshots/`. The baselines are macOS renders (the fonts are system stacks, so Linux draws other glyphs) and are compared only there. After a deliberate visual change, update them on a Mac with `npm run test-stories -- -u` and look at the new images before committing them. A story whose component renders in a portal (dialogs, drawers) sets `parameters: { screenshot: 'page' }`; a story that ends with focus in a field blurs it, so the screenshot doesn't depend on window focus.**
  Why: a component change reaches every page at once, and only a picture of each state catches what a computed-style check misses. Check: `npm run test-stories`.
  <!-- 2026-12-15: "Story tests plus a11y in verify.sh, and screenshot comparison" -->

## Surfaces

- **Never style callouts, notices, banners, or note items as rounded cards with a colored left accent border (`border-left` stripe + rounded corners); use flat hairline dividers (`1px solid var(--color-hairline)` / `--color-hairline-strong`) and uppercase monospace labels instead.** (Flat, unrounded feed rows may still carry an attention edge indicator.)
  Why: rounded cards with a colored left highlight stripe read as generic AI-generated UI rather than Sidenote's tactile Ledger stationery.
  <!-- 2026-12-04: "the typical roudned cards with highlight color on the left reak of AI" -->

- **Stay on the radius scale in `tokens.css`: square page surfaces (`--radius-plate`), `--radius-sm` (6px) for controls, menus and popovers, `--radius-md`/`-lg` for larger sheets. A nested element's radius is its parent's minus the padding between them (6px with 2px padding holds 4px). Full rounding (`--radius-pill`) is for dots and badges, never for desktop chrome, popovers or buttons: the desktop's floating navigation is a hanging tab on `--radius-lg`, not a capsule.**
  Why: one capsule among 6px plates and square surfaces reads as a component from another product.
  <!-- 2026-12-14: "usually whats the design best practices on mixing roundness/radius? Like #1 but i think it clashes with the rest" -->

## Typography

- **Rendered markdown tables always span `100%` of the reading measure (`display: table; width: 100%`) inside an `overflow-x: auto` wrapper — never `display: block` on `<table>`.**
  Why: shrink-wrapped tables waste space and misalign against full-width prose and wide reading layouts.
  <!-- 2026-12-04: "things like tables do not take the width" -->

## Spacing & layout

- **App navigation: on desktop (`> 820px`) a `52px` masthead holds the app icon (the logo, back to Today) on the left, the sections in the middle as a hanging tab, and Preferences on the right. The tab holds `Today · Days · Context · Agents · Attention` (ui-sdk `Tabs` rendered as route links), a hairline, and search (`⌘K`). At rest the tab is part of the desk; once the page scrolls it drops from the top edge as a material (blur, hairline, shadow), square where it meets the edge and `--radius-lg` at the bottom, holding `--radius-sm` items (12 − 6px padding). The selected section sits on a plate that slides on `--ease-spring`. Scrolling down folds the labels to icons, scrolling up opens them again; labels also fold when the bar is too narrow for them (a container query, not a breakpoint). Labels filter on the pages they filter (a `LabelFilterMenu` in the page header of Today and Days, a `Select` on Search); there is no Correspondents control: Agents lists them and its tab carries a dot when one missed a run. Never a left rail or collapsible sidebar, and never a full-pill capsule on desktop. On phones (`≤ 820px`) keep the floating bottom tab bar (`Today · Days · Context · Agents · Attention` + the capture button) as equal columns with the icon over a small label (labels give way on a bar under 300px); the selected column sits on a tinted plate. Tapping opens a section; dragging across the bar scrubs: the plate follows the finger 1:1, rubber-bands past the ends, and on release is thrown to the tab nearest where the flick was heading, landing with a spring that starts at the finger's speed (Motion). The phone's top bar shows the logo. While reading an entry, scrolling down slides the top bars away and compacts the tab bar to icons; scrolling up, the top or the end brings both back. Labels show as a horizontally scrolling chip strip on phones — never a top tab strip or a page-title switcher sheet.**
- **Switching section, the new page arrives from the side of the tab you moved toward (12px and a fade over `--motion-base`); the sheet itself stays put. Reduced motion keeps only the fade.**
- **A button caption may give way before the title does: mark it `data-label-collapse` inside `PageHeaderActions` and it hides when the header is under 720px, leaving the icon. An active filter keeps its name, truncated, because it is state.**
  <!-- 2026-12-15: prototypes "Merged header" vs "Floating island" → island; pill clashed with the radius scale → round 2 Plate / Hanging tab / Ink strip → "prefer the hanging tab but with better spacing. Also, change the sidenote on the left for the logo"; "consider buttons showing or hiding the label depending on available space"; Labels into pages, Motion for the drag -->
- **Sections switch with ⌘1…⌘5 (Ctrl elsewhere), never arrow keys: arrows belong to the page (days, the score), so the masthead tabs use manual activation and a mouse click hands focus back to the page. Holding ⌘ alone for ~450ms turns each tab's icon into its `⌘n` badge in place (fade and slight scale, no layout shift); releasing, clicking or any other key hides them.**
  Why (inferred; approved with "write all"): the top masthead gives every desktop page the full width, and on phones the sections stay where the thumb reaches.
  <!-- 2026-12-04: "could we explore tab based navigations?" → "like for now masthead but on mobile not that good. iterate" → "mobile thumb its okay in this case. so we could combine the two right?" -->

- **Desktop feed and list screens use flat hairline-divided rows inside the framed `--color-surface` canvas under the top masthead (see App navigation) and a tabular monospace time/date gutter (`64px`) — never stacked shadowed card boxes or collapsible summary banners above the stream.**
  Why: keeps daily surfaces dense in the best way possible and quick to scan without card-soup visual noise.
  <!-- 2026-12-03: "folio fully discarded. Ledger is by far the best when it comes to desktop, its dense in the best way possible and quick to scan." -->

- **Detail screens are one document in one column, on every width: a single top bar (Back, then actions), the title, one meta line under it, the text, and an end section. The meta line is the interface: the author opens a Details popover (kind, entry id and key, the rewrite hint), due and labels edit in place, and a "notes · changes ↓" link jumps to the end. The end section starts with an "End of …" mark, asks a question only when something is left to decide (an open task: Done / Snooze; an entry asking: Dismiss / Snooze / Keep unread), then "Your notes" with its composer, then "Mentioned in" when other entries link here, then History folded into one line. No property strip, no sidecar, no phone view switch.**
  Why: four stacked header bands and a sidebar that couldn't be closed buried the document; reading top to bottom ends where the decisions and notes are.
  <!-- 2026-12-15: four rounds of prototypes; "End matter much better" -> picked "Rhythm" -->

- **Desktop directory/management screens (Agents, Context, Labels) use the Roster master-detail layout inside the framed `--color-surface` canvas: a flat hairline-divided list with a tabular monospace status/time gutter paired with a recessed `--color-surface-slip` right inspector pane (inline create/edit/secret handoff rather than modal dialogs); on phones (`≤ 820px`), tapping a row opens that inspector in a mobile-only bottom `Drawer`.**
- **Attention is a score, not a dashboard: one staff per thread across the day (you as solid or outlined bars, agents waiting as a hatched band, running as a thin line, time away hatched), with the day's notes written under it as prose computed from the derivation. A sentence about a moment gets a numbered mark on the score; hovering or picking either lights the other, and picking zooms to it. The score opens on the whole day and zooms (brush, pinch, ⌘ scroll, keys), keeping the same hours when the day changes. Days are a filmstrip of fingerprints: down the left on a desk, across the top on phones, with the score sticky under it. No KPI tiles, no charts of totals.**
  Why: matches Today and Entry Detail's 2-column Ledger rhythm and keeps inspecting, editing, and provisioning in context without modal interruption.
  <!-- 2026-12-04: "love the roster, use that" -->

- **Desktop search and archive screens use the Catalog full-width tabular register inside the framed `--color-surface` canvas: a single-column query and inline filter-token bar (Kind, Author, Label `Select` controls + `All | Needs you | Open tasks` scope switch) over hairline-divided aligned columns (`Date | Author | Entry | Kind/State`), with no side facet rail or split preview pane; on phones (`≤ 820px`), collapse into compact stacked rows with a single horizontally scrollable filter strip.**
  Why: dedicating the full sheet width to aligned columns maximizes scan density across historical entries without duplicating sidebar facets or cramping rows beside a preview pane.
  <!-- 2026-12-04: "like catalog" -->

- **On phones (`≤ 820px`), fold the desktop left time/date gutter right-aligned into each row's top metadata line, and switch between primary and secondary views (e.g., `Feed | Tasks`) with a top `SegmentedControl` rather than stacking collapsible drawers above the feed or pushing secondary panes below the fold.**
  Why: preserves Ledger's scan density and horizontal reading width on 320–390px screens while keeping secondary lists one tap away.
  <!-- 2026-12-03: "The problem is that on phones not so much. How could we improve it?" -> "yes, go A" -->

- **On phones (`≤ 820px`), Today's own header is the top bar: the date takes the wordmark's place (same serif, same 56px bar and material as `.mobile-bar`), followed on the right by the Urgent pill, search and Preferences. The shell's `.mobile-bar` is hidden on Today and stays on every other page. Below 360px the Urgent pill shows only its dot and arrow.**
  Why: two stacked bars (wordmark, then date) spent a row above the feed on the screen opened most; the wordmark adds nothing on the home screen.
  <!-- 2026-12-06: "Also implemente the todays phone header" -->

- **A feed or archive row has two looks, loud and quiet, and one rule decides which (`isSettled` in `web/src/lib/format.ts`): loud while it asks for me, is unread or changed since I read it, or is an open task; quiet (`data-quiet`, dimmed) once it is read, done, dismissed or snoozed. Unread rows also get the accent dot and a heavier title. Snoozed rows stay quiet until they wake. Any entry, mine included, can be marked unread (entry menu, `U` on Today) to keep it loud; what I write starts read. Today's feed never stamps a row `dismissed`; the Archive's state column may.**
  Why: a read row that still looked as loud as an unread one read as "needs your attention", and dismissed rows got a third, in-between look. Read/unread is the model people already know from mail.
  <!-- 2026-12-07: "this should be a simple read/not read situation. I kinda read the Edpuzzle-claude one but appears like I need to pay attention to it" -->
  <!-- 2026-12-07: "I should also be able to un-read something, that way my notes could be more prominent if I want" -->

## Interaction

- **Always build interactive UI controls (buttons, checkboxes, inputs, textareas, popovers, dialogs, collapsibles, segmented controls, toasts) with `@ui-sdk/react/*` primitives rather than hand-rolled `<button>` or `role=` widget markup, and keep `<meta property="csp-nonce" />` in `web/index.html`.**
  Why: keeps keyboard navigation, focus management, ARIA, mobile sheet presentation (`presentation="auto"`), strict CSP compatibility, and agent readiness consistent across every page. Check: `scripts/check-ui-sdk.sh`.
  <!-- 2026-12-03: "rebuild the prototypes with ui sdk" -->

- **Long-form reading screens provide a persisted reading-view popover (`Width: Normal | Wide`, `Text size`, `Typeface`) and an automatic outline whenever the document has 2+ headings: on desktop an `EdgeOutline` (a mark per heading on the pane's left edge, opening to labels on hover or focus, with dotted marks for Your notes and History), on phones a `Contents` popover/sheet from the top bar.**
  Why: entries range from quick notes to wide, data-heavy reports, so reading measure, typography, and section jumping need to adapt to the document.
  <!-- 2026-12-04: "the reading experience i would want to adapt it a bit, like wider or normal and this kinds of things" + "also i would need a table of contents for sure" -->

- **Edit in place, never in a form: the meta line's values (Due, Labels) open their picker in a `Popover` from the value itself, and title and text edit inside the reading measure (`e`). Content an agent rewrites on its next keyed post (title, text, labels, due, kind) is shown read-only with a one-line hint (in the Details popover) pointing to your notes, never offered as an edit that will be lost.**
  Why: "small on my side" means short, not frozen, and an edit that silently disappears on the agent's next run is worse than no edit.
  <!-- 2026-12-05: "Make them read only first" -->

- **Selecting text in an entry's body shows a citation bubble above the selection once the pointer lifts (below it on touch, clear of the system menu): an inverted ink plate on `--radius-sm` with the uppercase mono label `CITE FOR AGENT │ C`, which turns into `✓ CITED`. It copies the passage as a markdown quote followed by the entry's reference line. `C` copies the citation while text is selected and the reference otherwise. No bubble while editing or viewing a diff.**
  Why: quoting the exact passage is the common case when handing an entry to an agent; the bubble sits where the selection is, and the mono label matches the rest of the Ledger chrome.
  <!-- 2026-12-14: "i think bubble its better Ux, but lets iterate the UI" → "go with ink mono" -->

- **The command palette (⌘K) shows a preview pane of the highlighted result beside the results list on desktop (an entry's excerpt and labels, the entries under a label, an agent's recent dispatches); phones (`≤ 820px`) drop the preview and keep the list.**
  Why: you can confirm it's the right entry before opening it, without leaving the palette.
  <!-- 2026-12-04: "folio much better" -->

- **App-wide settings (Preferences) open in an edge `Drawer` (right on desktop, bottom on phones, `≤ 820px`) over the current page, not as their own page or a centered dialog. Each theme option is a small sheet drawn in that theme's real colors, not a word or a segmented control.**
  Why: you can try a setting while still seeing the page you were on, and you can see what a theme looks like before you pick it.
  <!-- 2026-12-04: "like the margin" -->
