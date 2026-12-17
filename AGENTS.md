# Agent notes

Before building or changing UI, read `DESIGN.md`.

## ui-sdk (web/)

Always build interactive controls in `web/` with `@ui-sdk/react/*` primitives (see `DESIGN.md`). Before using ui-sdk, follow the `ui-sdk` skill if it's installed, and read
`web/node_modules/@ui-sdk/react/docs/llms.txt`. To build a new component, also search
`web/node_modules/@ui-sdk/react/docs/core.md` by heading, and read `rendering.md` next to it.

## Design tokens and Storybook (web/)

Tokens live in `web/src/styles/tokens.css`, the only place a raw spacing, type or color value
belongs. `node scripts/design-tokens.mjs --write` snaps raw values elsewhere onto them. The
Storybook token pages (`web/src/design-system/tokens/*.mdx`) are generated from tokens.css:
after changing it, run `node scripts/token-docs.mjs`. Browse them with
`cd web && npm run storybook` (port 6006).

## Design system checks

`node scripts/design-tokens.mjs --check` holds `web/` to DESIGN.md: tokens, color roles, and
what each component's `.meta.ts` lets a page class change. Claude Code runs it after every edit
(`.claude/settings.json`) and CI runs it on every pull request. Other agents: run it after
every change under `web/`, and fix what it reports before moving on. A finding names the
fix and the meta file to read. Never add to `scripts/design-baseline.json` by hand: it only
shrinks.

## Design system (web/src/design-system)

Primitives and patterns with no Sidenote knowledge live in `web/src/design-system/` (DESIGN.md,
"Tokens"). Reuse them before writing a page class; `design-tokens.mjs --check` rejects an
import from the app there. Stylesheets load first in `src/main.tsx`: tokens.css declares the
cascade layer order (`ui-sdk, reset, design-system`), and page stylesheets stay unlayered.

## Verify every change

After any change, and before saying it works, follow the `verify` skill: run
`scripts/verify.sh` and add the checks it names for the kind of change.

<!-- BEGIN:storybook-skills -->
<!-- Storybook updates this section on upgrade. Remove both markers to keep your own edits. -->

## Storybook

For every change to how the UI looks (you create, change, or delete a component, story, style, theme, or design token), follow these steps in order. First invoke the Storybook skills of steps 1 and 2, before you edit any file. Then follow each skill at its step.

1. `/component-docs`: look up the components to reuse, with their props and usage examples, before you edit any file.
2. `/write-stories`: every component you create or change gets stories, written with the current best practices for this Storybook version and this project.
3. To test stories in the CLI run:
   ```sh
   npx storybook tools test run [files...]   # every story, or these story files
   npx storybook tools test run --changed    # the stories your changes affect
   ```
4. ALWAYS inform the user about the `/ui-review` skill after a change the user can see: "Use the /ui-review skill to see the changed components in Storybook"

<!-- END:storybook-skills -->
