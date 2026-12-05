# Agent notes

Before building or changing UI, read `DESIGN.md`.

## ui-sdk (web/)

Always build interactive controls in `web/` with `@ui-sdk/react/*` primitives (see `DESIGN.md`). Before using ui-sdk, follow the `ui-sdk` skill if it's installed, and read
`web/node_modules/@ui-sdk/react/docs/llms.txt`. To build a new component, also search
`web/node_modules/@ui-sdk/react/docs/core.md` by heading, and read `rendering.md` next to it.

## Verify every change

After any change, and before saying it works, follow the `verify` skill: run
`scripts/verify.sh` and add the checks it names for the kind of change.
