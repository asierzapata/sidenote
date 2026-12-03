# Sidenote Design Rules

Project-level design taste rules for `web/`, distilled from design reviews.

## Spacing & layout

- **Desktop feed and list screens use flat hairline-divided rows inside the framed `--color-surface` canvas with a slim left rail (`212px`) and a tabular monospace time/date gutter (`64px`) — never stacked shadowed card boxes or collapsible summary banners above the stream.**
  Why: keeps daily surfaces dense in the best way possible and quick to scan without card-soup visual noise.
  <!-- 2026-12-03: "folio fully discarded. Ledger is by far the best when it comes to desktop, its dense in the best way possible and quick to scan." -->

- **On phones (`≤ 820px`), fold the desktop left time/date gutter right-aligned into each row's top metadata line, and switch between primary and secondary views (e.g., `Feed | Tasks`) with a top `SegmentedControl` rather than stacking collapsible drawers above the feed or pushing secondary panes below the fold.**
  Why: preserves Ledger's scan density and horizontal reading width on 320–390px screens while keeping secondary lists one tap away.
  <!-- 2026-12-03: "The problem is that on phones not so much. How could we improve it?" -> "yes, go A" -->

## Interaction

- **Always build interactive UI controls (buttons, checkboxes, inputs, textareas, popovers, dialogs, collapsibles, segmented controls, toasts) with `@ui-sdk/react/*` primitives rather than hand-rolled `<button>` or `role=` widget markup, and keep `<meta property="csp-nonce" />` in `web/index.html`.**
  Why: keeps keyboard navigation, focus management, ARIA, mobile sheet presentation (`presentation="auto"`), strict CSP compatibility, and agent readiness consistent across every page. Check: `scripts/check-ui-sdk.sh`.
  <!-- 2026-12-03: "rebuild the prototypes with ui sdk" -->
