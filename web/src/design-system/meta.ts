// What each design-system component is for, what it is not for, and what a caller may
// restyle. One `<Name>.meta.ts` sits next to each component module. Two tools read them:
// scripts/token-docs.mjs writes the Overview page's tables from them, and
// scripts/design-tokens.mjs --check holds every call site to `restyle` and `replaces`.

/** CSS properties that place a component without changing how it looks. */
export const LAYOUT = [
  'display', 'position', 'inset', 'top', 'right', 'bottom', 'left', 'z-index',
  'margin', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left', 'margin-inline', 'margin-block',
  'margin-inline-start', 'margin-inline-end', 'margin-block-start', 'margin-block-end',
  'width', 'min-width', 'max-width', 'inline-size', 'min-inline-size', 'max-inline-size',
  'flex', 'flex-grow', 'flex-shrink', 'flex-basis', 'align-self', 'justify-self', 'place-self', 'order',
  'grid-area', 'grid-column', 'grid-row', 'grid-column-start', 'grid-column-end', 'grid-row-start', 'grid-row-end',
  'visibility', 'container', 'container-type', 'container-name', 'view-transition-name', 'pointer-events',
] as const

/** CSS properties that move a component in or out without changing its look at rest. */
export const MOTION = [
  'opacity', 'transform', 'translate', 'scale', 'rotate', 'transform-origin', 'will-change',
  'transition', 'transition-property', 'transition-duration', 'transition-timing-function', 'transition-delay',
  'animation', 'animation-name', 'animation-duration', 'animation-timing-function', 'animation-delay', 'animation-fill-mode',
] as const

/** What a panel whose content is the caller's may also set: its size and how it lays out that content. */
export const CONTAINER = [
  'height', 'min-height', 'max-height', 'block-size', 'max-block-size',
  'padding', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'padding-inline', 'padding-block',
  'gap', 'row-gap', 'column-gap', 'overflow', 'overflow-x', 'overflow-y', 'overscroll-behavior',
  'flex-direction', 'flex-wrap', 'align-items', 'justify-content', 'grid-template-rows', 'grid-template-columns',
] as const

/** Page classes any part may carry, because they don't style it: they only hide or reveal it. */
export const UTILITIES = ['visually-hidden', 'reveal'] as const

export type ComponentMeta = {
  component: string
  kind: 'primitive' | 'pattern'
  /** The job, with the props that pick a look. */
  use: string
  /** Each case names why, and what to use instead. */
  whenNotToUse: { when: string; why: string; instead: string }[]
  /**
   * CSS properties a page class or inline style on a part may set, by part name; `*` is
   * every part, and `['*']` lets a part take anything. `layout`, `motion` and `container`
   * stand for those lists. Default: `{ '*': ['layout', 'motion'] }`. A part rendered with
   * `unstyled` brings its own look and isn't checked, but only where `unstyledAllowed` names it.
   */
  restyle?: Record<string, readonly string[]>
  /**
   * The only page classes a call site may pair with `unstyled` on this component, each with
   * why that surface can't use the shared look. Without an entry, `unstyled` is a finding.
   */
  unstyledAllowed?: Record<string, string>
  /**
   * For a part that is CSS only (no component, so no call site to read): the design-system
   * classes that draw it, each mapped to the `restyle` part that governs it. A page rule
   * whose subject is one of them may set only what that part allows.
   */
  classes?: Record<string, string>
  /** Raw elements this component replaces in app code. */
  replaces?: readonly string[]
  /** One correct call, copied from the app or a story. */
  example: string
}
