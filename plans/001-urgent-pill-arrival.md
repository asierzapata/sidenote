# 001 — Let the Urgent pill settle in when it arrives live

- **Status**: DONE
- **Commit**: 33e5597
- **Severity**: MEDIUM
- **Category**: Missed opportunities (preventing a jarring change)
- **Estimated scope**: 2 files, ~25 lines

## Problem

On Today, the Urgent / Needs-you pill is rendered conditionally and pops into the header
instantly when an agent raises something while the page is open (live updates over
`/api/v1/live`). On phones it now sits in the top bar right beside the search button, so the
pop is in the most-looked-at strip of the most-opened screen.

```tsx
/* web/src/routes/index.tsx:198 — current */
{asking.length > 0 && (
  <Button
    className="lg-status-pill"
    aria-label={urgentCount > 0 ? 'Urgent waiting' : 'Needs your eye'}
    data-urgent={urgentCount > 0 || undefined}
    onClick={jumpToAsking}
  >
```

```css
/* web/src/styles/ledger.css:538 — current */
.lg-status-pill {
  ...
  transition:
    background 150ms ease,
    transform 160ms var(--ease-out);
}
```

It must NOT animate when Today first renders with something already asking: then it appears
together with the whole page and animating it alone would single it out.

## Target

- A `data-arrive` attribute on the pill, present only once Today has been seen loaded with
  nothing asking (so the pill is a live arrival).
- `[data-arrive]` pills enter from `opacity: 0; transform: scale(0.95)` over 200ms
  `var(--ease-out)` (`cubic-bezier(0.23, 1, 0.32, 1)`), scaling from their right edge.
- Reduced motion: opacity only, 150ms ease, no scale.

```css
.lg-status-pill {
  transform-origin: right center;
  transition:
    background 150ms ease,
    opacity 200ms var(--ease-out),
    transform 160ms var(--ease-out);
}

.lg-status-pill[data-arrive] {
  transition:
    background 150ms ease,
    opacity 200ms var(--ease-out),
    transform 200ms var(--ease-out);
}

@starting-style {
  .lg-status-pill[data-arrive] {
    opacity: 0;
    transform: scale(0.95);
  }
}
```

## Repo conventions to follow

- Easing token `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)` is in `web/src/styles/tokens.css:170`. Use the token.
- Exemplar of `@starting-style` at top level: `web/src/styles/base.css:724-737` (`.reveal`).
- Reduced-motion blocks live at the end of each stylesheet; ledger's is `web/src/styles/ledger.css:1729`, where `.lg-status-pill` already gets `transition-duration: 0ms`.

## Steps

1. In `web/src/routes/index.tsx`, inside `HomeScreen` (after `const { data: home, isPending, error } = useHome(label)` at line 62 and after `asking` is defined at line 78), add:
   ```tsx
   // The pill only settles in when it arrives while Today is open, not on first load.
   const [pillCanArrive, setPillCanArrive] = useState(false)
   useEffect(() => {
     if (home && asking.length === 0) setPillCanArrive(true)
   }, [home, asking.length])
   ```
   Place it after line 79 (`urgentCount`) so `asking` exists. `useState`/`useEffect` are already imported.
   These hooks must sit above any early `return` in `HomeScreen` (check that the loading/error returns come after; if they come before line 79, put the hooks right after line 79 anyway only if it is above all returns, otherwise STOP and report).
2. On the pill `<Button className="lg-status-pill" ...>` add the prop `data-arrive={pillCanArrive || undefined}`.
3. In `web/src/styles/ledger.css`, replace the `transition` in `.lg-status-pill` (line 551-553) and add `transform-origin`, then add the `[data-arrive]` rule and the `@starting-style` block from Target directly after the `.lg-status-pill` rule.
4. In the reduced-motion block at `web/src/styles/ledger.css:1729`, append:
   ```css
   .lg-status-pill[data-arrive] {
     transition: opacity 150ms ease;
   }

   @starting-style {
     .lg-status-pill[data-arrive] {
       transform: none;
     }
   }
   ```
   (Must come after the existing `transition-duration: 0ms` list so it wins.)

## Boundaries

- Do NOT touch any other file. Do NOT change the pill's markup beyond the one prop.
- Do NOT animate exit (it disappears instantly when resolved; exits should be at least as fast as entries).
- If the code at the cited lines differs, STOP and report.

## Verification

- **Mechanical**: `cd web && npm run typecheck` passes.
- **Feel check**: load Today with nothing asking, then post an asking entry as an agent (or resolve all and raise one); the pill fades and grows in from 95% from its right edge in ~200ms. Reload with an asking entry present: the pill is simply there, no animation. At 10% playback the scale anchors on the right edge. With reduced motion, only the fade.
- **Done when**: both behaviours above are observed and typecheck passes.
