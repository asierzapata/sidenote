# Screen layouts

What each screen is made of: structure, behavior and the decisions behind them. These are product choices, not system rules. How things look (color, type, radii, surfaces) comes from `DESIGN.md` and `web/src/styles/tokens.css`; where this file and `DESIGN.md` disagree on looks, `DESIGN.md` wins. Breakpoints are the `--bp-*` steps: "phone" means 820px and under.

## App navigation

- Desktop: a 52px masthead holds the app icon (back to Today) on the left, the sections in the middle as one hanging tab, and Preferences on the right. The tab holds Today, Days, Context, Connections, Attention, a hairline, and search (⌘K). The selected section sits on a plate that slides on `--ease-spring`. Scrolling down folds the labels to icons and scrolling up opens them again. Labels also fold when the bar is too narrow (a container query, not a breakpoint).
- Never a left rail, a collapsible sidebar or a full-pill capsule on desktop.
- Sections switch with ⌘1 to ⌘5 (Ctrl elsewhere), never arrow keys: arrows belong to the page. The tabs use manual activation, and a mouse click hands focus back to the page. Holding ⌘ alone for about 450ms turns each tab's icon into its ⌘n badge in place, with no layout shift.
- Switching section, the new page arrives from the side of the tab you moved toward (12px and a fade over `--motion-base`). Reduced motion keeps only the fade.
- Labels filter on the pages they filter: a `LabelFilterMenu` in the page header of Today and Days, a `Select` on Search. There is no Correspondents control. Connections lists the agents, and its tab carries a dot when one missed a run.
- Phone: a floating bottom tab bar (Today, Days, Context, Connections, Attention, plus the capture button) as equal columns, icon over a small label (labels give way under 300px). Tapping opens a section. Dragging across the bar scrubs: the plate follows the finger 1:1, rubber-bands past the ends, and on release lands with a spring that starts at the finger's speed (Motion). The top bar shows the logo. While reading an entry, scrolling down slides the bars away and compacts the tab bar to icons.
- Labels show as a horizontally scrolling chip strip on phones, never a top tab strip or a page-title switcher sheet.
- A button caption in `PageHeaderActions` may give way before the title does: mark it `data-label-collapse` and it hides when the header is under 720px. An active filter keeps its name, truncated.

## Feed and list screens (Today, Days)

- Desktop: rows on the one canvas, separated by whitespace, with a tabular time or date gutter of `--gutter-time` on the left. No stacked cards and no collapsible summary banner above the stream.
- Phone: the gutter folds right-aligned into each row's top metadata line. A top `SegmentedControl` switches primary and secondary views (`Feed | Tasks`), never collapsible drawers above the feed.
- Today's own header is the phone top bar: the date takes the wordmark's place, followed on the right by the Urgent pill, search and Preferences. The shell's `.mobile-bar` is hidden on Today. Under 360px the Urgent pill shows only its dot and arrow.
- A row is loud or quiet, and `isSettled` in `web/src/lib/format.ts` decides: loud while it asks for me, is unread or changed since I read it, or is an open task. Quiet (`data-quiet`, dimmed) once it is read, done, dismissed or snoozed. Snoozed rows stay quiet until they wake. Any entry, mine included, can be marked unread (entry menu, `U` on Today). What I write starts read. Today's feed never stamps a row `dismissed`; the Archive's state column may.

## Entry detail

One document in one column on every width: a single top bar (Back, then actions), the title, one meta line, the text, and an end section.

- The meta line is the interface. The author opens a Details popover (kind, entry id and key, the rewrite hint). Due and labels edit in place from their value, in a `Popover`. A "notes and changes" link jumps to the end.
- The end section starts with an "End of" mark. It asks a question only when something is left to decide (an open task: Done or Snooze; an entry asking: Dismiss, Snooze or Keep unread). Then "Your notes" with its composer, then "Mentioned in" when other entries link here, then History folded into one line.
- No property strip, no sidecar, no phone view switch.
- Content an agent rewrites on its next keyed post (title, text, labels, due, kind) is read-only, with a one-line hint in the Details popover pointing to your notes. Never offer an edit that will be lost.
- Long documents get a persisted reading-view popover (Width Normal or Wide, Text size, Typeface) and, with 2 or more headings, an outline: an `EdgeOutline` on desktop, a Contents popover or sheet from the top bar on phones.
- Rendered markdown tables span 100% of the reading measure inside an `overflow-x: auto` wrapper, never `display: block` on the table.
- Selecting text in the body shows a citation bubble above the selection once the pointer lifts (below it on touch). It is an ink plate on `--radius-sm` reading "Cite for agent" with its key `C`, then "Cited". It copies the passage as a markdown quote with the entry's reference line. `C` copies the citation while text is selected and the reference otherwise. No bubble while editing or viewing a diff.

## Directory and management screens (Connections, Context, Labels)

Master and detail: a list with a tabular status or time gutter beside an inspector, as a `SplitPane`. Create, edit and the secret handoff happen inline in the inspector, not in modal dialogs. On phones the inspector opens in a bottom `Drawer`.

Connections is two of these under one header: a switch picks Agents (who writes here, `/agents`) or Destinations (where entries reach me, `/destinations`). On phones the switch stands in for the title.

## Search and archive

A single column: a query and inline filter bar (Kind, Author, Label `Select` controls and an `All | Needs you | Open tasks | Later | Unread | Deleted` scope switch) over aligned columns (Date, Author, Entry, Kind and state). No facet rail and no preview pane. On phones the rows stack compactly and the filters become one horizontally scrolling strip.

## Attention

A score, not a dashboard: one staff per thread across the day (you as solid or outlined bars, agents waiting as a hatched band, running as a thin line, time away hatched), with the day's notes written under it as prose computed from the derivation. A sentence about a moment gets a numbered mark on the score; hovering or picking either lights the other, and picking zooms to it. The score opens on the whole day and zooms (brush, pinch, ⌘ scroll, keys), keeping the same hours when the day changes. Days are a filmstrip of fingerprints: down the left on desktop, across the top on phones, with the score sticky under it. No KPI tiles, no charts of totals.

## Command palette and Preferences

- The command palette (⌘K) shows a preview of the highlighted result beside the list on desktop (an entry's excerpt and labels, the entries under a label, an agent's recent dispatches). Phones drop the preview.
- Preferences open in an edge `Drawer` (right on desktop, bottom on phones) over the current page, never their own page or a centered dialog. Each theme option is a small sheet drawn in that theme's real colors, not a word or a segmented control.
