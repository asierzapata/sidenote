# 005 — One glass pill that slides to the selected tab

- **Status**: DONE
- **Commit**: c955783
- **Severity**: LOW
- **Category**: Missed opportunities (spatial consistency)
- **Estimated scope**: 2 files (`web/src/routes/__root.tsx`, `web/src/styles/base.css`), ~40 lines

## Problem

On phones (`≤ 820px`) each tab in the bottom bar draws its own selected background, so
switching tabs makes the pill jump. Every other switch in the app already slides its
indicator (desktop masthead `.lg-mast-indicator`, Feed|Tasks `.lg-mobile-switch-ind`,
Archive `.sr-seg-ind`); the phone tab bar is the odd one out.

```tsx
/* web/src/routes/__root.tsx:~291 — current */
<nav className="tabbar" aria-label="Sections">
  {navItems.map((t) => (
    <Link key={t.to} to={t.to} search={...} className="tabbar-item"
      activeOptions={{ exact: t.to === '/', includeSearch: false }}>
      {t.icon}
      <span>{t.label}</span>
      {t.dot && <span className="urgent-dot" aria-label="Something urgent is waiting" />}
    </Link>
  ))}
</nav>
```

```css
/* web/src/styles/base.css:~928 — current, inside @media (max-width: 820px) */
.tabbar-item[data-status='active'] {
  color: var(--color-accent);
  background: color-mix(in srgb, var(--color-text) 8%, transparent);
  box-shadow: inset 0 1px 0 color-mix(in srgb, var(--glass-edge) 60%, transparent);
}
```

## Target

- One `<span className="tabbar-ind" aria-hidden="true" />` as the FIRST child of `.tabbar`,
  absolutely positioned over tab N via `--tab-i`, sliding with
  `transform 220ms var(--ease-out)` (`cubic-bezier(0.23, 1, 0.32, 1)`). No stretch, no bounce.
- The page content still swaps instantly; only the pill moves. No animation on first render
  (the transition only plays when `--tab-i` changes).
- When no tab is active (e.g. `/search`, `/labels`, `/entries/…`), the pill fades out
  (`opacity 0`, 150ms ease) and does not slide.
- Active tab keeps the accent colour; its own background and box-shadow move to the pill.
- Reduced motion: no slide (`transition: opacity 150ms ease` only).

## Steps

1. In `web/src/routes/__root.tsx`, next to `navItems` (~line 117), compute the active index
   using the same rule as the Links (`'/'` exact; others match `path === to || path.startsWith(to + '/')`),
   with `path` from line 88:
   ```tsx
   const activeTab = navItems.findIndex((t) =>
     t.to === '/' ? path === '/' : path === t.to || path.startsWith(`${t.to}/`),
   )
   ```
2. Render the pill as the first child of `<nav className="tabbar" …>`:
   ```tsx
   <span
     className="tabbar-ind"
     aria-hidden="true"
     data-hidden={activeTab < 0 || undefined}
     style={{ '--tab-i': Math.max(activeTab, 0) } as React.CSSProperties}
   />
   ```
   (Import the `CSSProperties` type from 'react' if `React` is not in scope: `import type { CSSProperties } from 'react'` and cast `as CSSProperties`.)
3. In `web/src/styles/base.css`, inside the phone media query:
   - add `position: relative;` to `.tabbar` (it has `padding: 5px; gap: 2px;` and 4 equal `flex: 1 1 0` items),
   - add `z-index: 1;` to `.tabbar-item` (so labels sit above the pill),
   - change `.tabbar-item[data-status='active']` to only `color: var(--color-accent);` (remove its background and box-shadow),
   - add:
   ```css
   .tabbar-ind {
     position: absolute;
     top: 5px;
     bottom: 5px;
     left: 5px;
     width: calc((100% - 10px - 3 * 2px) / 4);
     border-radius: var(--radius-pill);
     background: color-mix(in srgb, var(--color-text) 8%, transparent);
     box-shadow: inset 0 1px 0 color-mix(in srgb, var(--glass-edge) 60%, transparent);
     transform: translateX(calc(var(--tab-i, 0) * (100% + 2px)));
     transition:
       transform 220ms var(--ease-out),
       opacity 150ms ease;
     pointer-events: none;
   }

   .tabbar-ind[data-hidden] {
     opacity: 0;
     transition: opacity 150ms ease;
   }
   ```
   Note `width: calc(...)` uses the `.tabbar` content box: `100%` of an absolutely positioned child resolves against the padding box, so subtract both 5px paddings (10px) and the three 2px gaps.
4. Outside the media query (desktop), `.tabbar-ind` must not show: the whole `.tabbar-wrap` is already hidden on desktop; confirm with a 1440px screenshot. If it is not hidden, add `.tabbar-ind { display: none; }` at top level and re-enable `display: block` in the phone query.
5. In the reduced-motion block (`base.css`, `@media (prefers-reduced-motion: reduce)`), add `.tabbar-ind { transition: opacity 150ms ease; }`.

## Boundaries

- Only `web/src/routes/__root.tsx` and `web/src/styles/base.css`. Do NOT touch the `.tabbar-item:active` press rule, the urgent dot, or the capture button.
- Another agent is editing `web/src/routes/entries.$id.tsx` and `web/src/styles/entry.css` concurrently; never touch those.
- If the code differs from the excerpts, STOP and report.

## Verification

- **Mechanical**: `cd web && npm run typecheck`; `scripts/check-ui-sdk.sh`.
- **Feel check**: at 390×844 tap Today → Agents: the pill glides across in ~220ms while the Agents page is already shown; at 10% playback no stretching, it ends exactly under Agents (left/right edges match the item's box). Open an entry from Today: the pill fades out in place. Reload on /agents: the pill is already under Agents, no slide. Reduced motion: it jumps.
- **Done when**: pill bounds equal the active `.tabbar-item` bounds (±1px) on all four tabs at 390px and 320px.
