# 003 — Custom date picker settles in inside the Snooze and Due menus

- **Status**: DONE
- **Commit**: 33e5597
- **Severity**: LOW
- **Category**: Missed opportunities (preventing a jarring change)
- **Estimated scope**: 2 files, 2 one-line className edits

## Problem

Choosing "Pick a date and time…" swaps the item for a date field instantly:

```tsx
/* web/src/components/SnoozePopover.tsx:138 */ {picking && (<div className="snooze-menu-custom">
/* web/src/components/DuePopover.tsx:154 */    {picking && (<div className="snooze-menu-custom">
```

## Target

Add the existing `.reveal` utility (`web/src/styles/base.css:724`: opacity 0 → 1,
translateY(-4px) → 0, 200ms `var(--ease-out)`, fade only under reduced motion). Do not animate
the sheet's height; ui-sdk owns the sheet.

## Steps

1. `web/src/components/SnoozePopover.tsx:139`: `className="snooze-menu-custom"` → `className="snooze-menu-custom reveal"`.
2. `web/src/components/DuePopover.tsx:155`: same.

## Boundaries

- className edits only; no CSS, no other files. STOP if lines differ.

## Verification

- **Mechanical**: `cd web && npm run typecheck`.
- **Feel check**: open Snooze on a task (desktop popover and phone sheet), pick "Pick a date and time…": the field fades in from 4px above in ~200ms. Same for a task's due date picker. Opening Snooze with the `s` key stays instant (the popover itself, unchanged).
- **Done when**: both pickers settle in.
