// Media queries for TypeScript, on the --bp-* steps in styles/tokens.css.
// scripts/design-tokens.mjs --check keeps these on the steps and rejects a width query
// written anywhere else.

/** Phone layout: tab bar, sheets, one column (--bp-phone). */
export const PHONE = "(max-width: 820px)";

/** Wall displays (--bp-wall). */
export const WALL = "(min-width: 1800px)";
