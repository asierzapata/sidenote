# 002 — Inspector save buttons settle in instead of popping

- **Status**: DONE
- **Commit**: 33e5597
- **Severity**: LOW
- **Category**: Missed opportunities (preventing a jarring change)
- **Estimated scope**: 3 files, 4 one-line className edits

## Problem

In the Roster inspectors, the Reset/Save (Agents, Labels rename), Merge (Labels) and
Save (Context edit) action rows mount the moment a field becomes dirty and appear with no
bridge:

```tsx
/* web/src/routes/agents.tsx:519 */          {dirty && (<div className="ag-pane-actions">
/* web/src/routes/labels.tsx:235 */          {renameDirty && (<div className="ag-pane-actions">
/* web/src/routes/labels.tsx:292 */          {target && (<div className="ag-pane-actions">
/* web/src/routes/context.tsx:1201 */        {(mode === 'create' || dirty) && (<div className="ag-pane-actions">
```

## Target

Use the existing, currently unused `.reveal` utility (`web/src/styles/base.css:724`):
opacity 0 → 1 and translateY(-4px) → 0 over 200ms `var(--ease-out)`, no exit animation,
reduced motion keeps the fade only (already handled at `base.css:999-1009`). No CSS changes.

## Repo conventions to follow

- `.reveal` exists for exactly this ("An inline form or panel that opens in place (Labels, Agents) settles in instead of appearing. No exit.").

## Steps

1. `web/src/routes/agents.tsx:520`: `<div className="ag-pane-actions">` → `<div className="ag-pane-actions reveal">` (only the one inside `{dirty && (`; leave line 237, the create form, alone).
2. `web/src/routes/labels.tsx:236`: same change (inside `{renameDirty && (`).
3. `web/src/routes/labels.tsx:293`: same change (inside `{target && (`).
4. `web/src/routes/context.tsx:1202`: `className="ag-pane-actions"` → `className={mode === 'edit' ? 'ag-pane-actions reveal' : 'ag-pane-actions'}` (in create mode the row arrives with the whole form, so it must not animate alone). Leave `context.tsx:768` alone.

## Boundaries

- className edits only. Do NOT edit any CSS. Do NOT touch other `ag-pane-actions`.
- If lines don't match, STOP and report.

## Verification

- **Mechanical**: `cd web && npm run typecheck`; `scripts/check-ui-sdk.sh` passes.
- **Feel check**: on /agents select an agent, change its name: the Reset/Save row fades down 4px into place in ~200ms. Reset: it vanishes instantly. Same on /labels (rename, and picking a Merge target) and on /context editing an item. Creating a new context item: the actions are just there.
- **Done when**: the four rows animate as described.
