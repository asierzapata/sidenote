# Animation plans

| # | Plan | Severity | Status |
| --- | --- | --- | --- |
| 001 | [Urgent pill settles in on live arrival](001-urgent-pill-arrival.md) | MEDIUM | DONE |
| 002 | [Inspector save buttons settle in](002-pane-actions-reveal.md) | LOW | DONE |
| 003 | [Custom date picker settles in](003-snooze-custom-reveal.md) | LOW | DONE |
| 004 | [Tab bar urgent dot fades in](004-tab-dot-arrival.md) | LOW | DONE |
| 005 | [Sliding glass pill in the tab bar](005-tabbar-sliding-pill.md) | LOW | DONE |
| 006 | [Tab bar compacts while reading an entry](006-entry-tabbar-minimize.md) | LOW | DONE |

Order: any; they touch disjoint files (001: index.tsx + ledger.css; 002: agents/labels/context
.tsx; 003: SnoozePopover/DuePopover.tsx; 004: base.css). No dependencies.

005 and 006 touch disjoint files (005: __root.tsx + base.css; 006: entries.$id.tsx + entry.css) and can run in parallel.
