# 004 — The tab bar's urgent dot fades in

- **Status**: DONE
- **Commit**: 33e5597
- **Severity**: LOW
- **Category**: Missed opportunities (state indication)
- **Estimated scope**: 1 file, ~20 lines CSS

## Problem

The red dot on the phone tab bar's Today tab (`web/src/routes/__root.tsx:302`,
`{t.dot && <span className="urgent-dot" .../>}`) appears with no transition when
attention data arrives.

```css
/* web/src/styles/base.css:936 — current (inside @media (max-width: 820px)) */
.tabbar-item .urgent-dot {
  position: absolute;
  top: 7px;
  right: calc(50% - 17px);
}
```

## Target

Enter from `opacity: 0; transform: scale(0.9)` over 200ms `var(--ease-out)`. Never from
`scale(0)`. Reduced motion: opacity only.

```css
.tabbar-item .urgent-dot {
  position: absolute;
  top: 7px;
  right: calc(50% - 17px);
  transition:
    opacity 200ms var(--ease-out),
    transform 200ms var(--ease-out);
}

@starting-style {
  .tabbar-item .urgent-dot {
    opacity: 0;
    transform: scale(0.9);
  }
}
```

## Repo conventions to follow

- Exemplar: `.reveal` + top-level `@starting-style` at `web/src/styles/base.css:724-737`.
- Reduced motion block: `web/src/styles/base.css:999`.

## Steps

1. In `web/src/styles/base.css`, add the `transition` lines to the existing `.tabbar-item .urgent-dot` rule (line ~936, inside the phone media query).
2. Directly after that rule, still inside the same media query, add the `@starting-style` block from Target.
3. In the reduced-motion block (`base.css:999`), add:
   ```css
   @starting-style {
     .tabbar-item .urgent-dot {
       transform: none;
     }
   }
   ```

## Boundaries

- Only `web/src/styles/base.css`, only the dot. Do NOT touch the global `.urgent-dot` rule (line 196). STOP if code differs.

## Verification

- **Mechanical**: `cd web && npm run build` passes.
- **Feel check**: at 390px on any tab except Today, raise an urgent entry: the dot fades and grows from 90% in ~200ms. Reduced motion: fade only.
- **Done when**: observed as above.
