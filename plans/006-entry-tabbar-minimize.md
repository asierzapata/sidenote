# 006 — Reading an entry on a phone, the tab bar shrinks out of the way

- **Status**: DONE
- **Commit**: c955783
- **Severity**: LOW
- **Category**: Missed opportunities (experiment: more reading room)
- **Estimated scope**: 2 files (`web/src/routes/entries.$id.tsx`, `web/src/styles/entry.css`), ~60 lines

## Problem

On the entry reading screen on phones, the 64px floating glass tab bar plus capture button
covers the bottom of the text the whole time. iOS 26 tab bars compact while you scroll down
and come back when you scroll up. Experiment, entry screen only.

The scroller on the entry page is `.en-main` (`web/src/routes/entries.$id.tsx:~704`,
`<article ref={mainRef} className="en-main" …>`; CSS `web/src/styles/entry.css:492`
`overflow-y: auto`). The tab bar is rendered by the shell (`.tabbar-wrap > .tabbar > .tabbar-item`,
plus `.tabbar-add`), styled in `base.css` inside `@media (max-width: 820px)`; do not edit those files.

## Target

- While on an entry, on phones only (`(max-width: 820px)`), with reduced motion OFF:
  - scrolling `.en-main` DOWN by ≥ 24px accumulated, once `scrollTop > 64`, sets
    `document.documentElement.dataset.tabbarMin = ''` (attribute `data-tabbar-min` on `<html>`);
  - scrolling UP by ≥ 24px accumulated, or `scrollTop <= 64`, or reaching within 24px of the
    bottom, removes it. Direction changes reset the accumulator (hysteresis, no flicker).
  - Listener is `{ passive: true }` and work is batched in `requestAnimationFrame`.
  - On unmount, and when the entry id changes, remove the attribute.
- Minimized look, transforms and opacity only (compositor-friendly):
  - `.tabbar-wrap` scales to `0.82` from `transform-origin: center bottom`;
  - tab labels fade to `opacity: 0` and icons move down `translateY(8px)` so they sit centred in the smaller pill;
  - transition `300ms var(--ease-drawer)` (`cubic-bezier(0.32, 0.72, 0, 1)`), both ways.
- Tabs and the capture button stay tappable when minimized (they are just smaller).
- Reduced motion: never minimize (the JS checks `matchMedia('(prefers-reduced-motion: reduce)')` and does nothing).

## Steps

1. In `web/src/routes/entries.$id.tsx`, in the component that owns `mainRef`, add an effect:
   ```tsx
   // Phones: shrink the shell's tab bar while reading down, bring it back on the way up.
   useEffect(() => {
     const el = mainRef.current
     const root = document.documentElement
     if (!el) return
     const phone = window.matchMedia('(max-width: 820px)')
     const still = window.matchMedia('(prefers-reduced-motion: reduce)')
     let lastY = el.scrollTop
     let acc = 0
     let frame = 0
     const set = (min: boolean) => {
       if (min) root.dataset.tabbarMin = ''
       else delete root.dataset.tabbarMin
     }
     const onScroll = () => {
       if (frame) return
       frame = requestAnimationFrame(() => {
         frame = 0
         if (!phone.matches || still.matches) return set(false)
         const y = el.scrollTop
         const dy = y - lastY
         lastY = y
         if (dy === 0) return
         if ((dy > 0) !== (acc > 0)) acc = 0
         acc += dy
         const nearBottom = el.scrollHeight - el.clientHeight - y < 24
         if (y <= 64 || nearBottom || acc <= -24) set(false)
         else if (acc >= 24) set(true)
       })
     }
     el.addEventListener('scroll', onScroll, { passive: true })
     return () => {
       el.removeEventListener('scroll', onScroll)
       cancelAnimationFrame(frame)
       set(false)
     }
   }, [id])
   ```
   Use whatever variable holds the entry id in that component for the dependency (look for the route param, e.g. `id` / `entryId`). The effect must run after `mainRef` is attached: if the component returns early (loading) before rendering the `<article ref={mainRef}>`, put the effect in the component that renders the article, or depend on the loaded entry so it re-runs once the article exists. `useEffect` and `useRef` are already imported.
2. In `web/src/styles/entry.css`, at the end of the file, add:
   ```css
   /* Phones, reading an entry: the shell's tab bar compacts while you scroll down
    * (data-tabbar-min on <html>, set by the entry page) and returns on the way up. */
   @media (max-width: 820px) {
     :root:has(.en-root) .tabbar-wrap {
       transform-origin: center bottom;
       transition: transform 300ms var(--ease-drawer);
     }

     :root:has(.en-root) .tabbar-item > svg,
     :root:has(.en-root) .tabbar-item > span:not(.urgent-dot) {
       transition:
         transform 300ms var(--ease-drawer),
         opacity 200ms var(--ease-drawer);
     }

     :root[data-tabbar-min]:has(.en-root) .tabbar-wrap {
       transform: scale(0.82);
     }

     :root[data-tabbar-min]:has(.en-root) .tabbar-item > span:not(.urgent-dot) {
       opacity: 0;
     }

     :root[data-tabbar-min]:has(.en-root) .tabbar-item > svg {
       transform: translateY(8px);
     }
   }

   @media (prefers-reduced-motion: reduce) {
     :root:has(.en-root) .tabbar-wrap,
     :root:has(.en-root) .tabbar-item > svg,
     :root:has(.en-root) .tabbar-item > span:not(.urgent-dot) {
       transition: none;
     }
   }
   ```

## Boundaries

- Only `web/src/routes/entries.$id.tsx` and `web/src/styles/entry.css`. Another agent is
  editing `web/src/routes/__root.tsx` and `web/src/styles/base.css` concurrently (it adds a
  `.tabbar-ind` span as the first child of `.tabbar`); never touch those files. Your selectors
  use `.tabbar-item > …` so they don't hit that span.
- Do NOT add dependencies. Do NOT animate height/width/padding.
- If the code differs from the excerpts, STOP and report.

## Verification

- **Mechanical**: `cd web && npm run typecheck`.
- **Feel check**: iPhone-size viewport, open a long entry, scroll the text down: after a short
  scroll the bar and + button shrink together toward the bottom centre, labels fade, icons settle
  centred; scroll up a little (≥ 24px): it grows back. Tiny jiggles don't toggle it. At the top
  and at the very bottom it's full size. Leave the entry: the bar is full size on the next page.
  Desktop (1440px): nothing changes. Reduced motion: never shrinks.
- **Done when**: all of the above observed.

## Follow-up: the top bars hide too

The same scroll signal (now `data-chrome-min` on `<html>`) also hides the top bars.
A first version slid the whole stage up and grew it with a negative margin. That moved
the text being read 156px on top of the finger's own scroll, relaid out the long article
when it started, and redrew the shell bar's backdrop blur every frame. It felt rough.

Now, on phones, the bars float over the reading pane instead. The shell's `.mobile-bar`
is `position: fixed`, and the entry bar and view switch sit in an absolutely positioned
`.en-chrome`. The pane pads its top by `--chrome-h`, which a ResizeObserver measures.
Hiding translates only the two opaque bars by `--chrome-h`, so the text never moves and
nothing is laid out again. Only the reading view hides them: switching to Margin or
History brings them back.
