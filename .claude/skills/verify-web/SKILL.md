---
name: verify-web
description: Verify a change to Sidenote's web app in a real browser with Vercel's agent-browser, against an isolated, seeded Sidenote that never touches ./data or the owner's key. Use after changing anything under web/ (or an API change that shows up in the UI), before saying a UI change works, and when asked to check, test, screenshot or verify the web app.
---

# Verify a web change

A change to the web app is verified when you have driven the changed flow in a browser and
seen the result, not when it type-checks. This skill runs a throwaway Sidenote, signs into
it with agent-browser, exercises the change and reports what you saw.

## 1. Type-check

```sh
cd web && npm run typecheck
```

Fix errors before going further.

## 2. Start the verify stack

`scripts/verify-stack.sh` builds the server, creates a fresh database in `.verify/`, starts
the API on `127.0.0.1:3100` and Vite on `localhost:5174`, seeds agents and entries with
`scripts/seed.mjs`, writes `.verify/env` and prints `READY`. It runs in the foreground and
cleans up on exit. It sits beside the normal dev stack (3000/5173) without touching it.

Reuse a running stack: if `.verify/env` exists and `curl -s localhost:5174` answers, skip to
step 3. Vite hot-reloads web changes. Restart the stack after a change to Rust code or
migrations, since the API process won't pick those up.

To start it, in Rex (`REX_SESSION` is set) use a tab so the user can watch it, reusing a
`Verify` tab if one exists (`rex window ls -s "$REX_SESSION" --json`):

```sh
rex window new -s "$REX_SESSION" Verify -c <repo root> --keep-open --focus=false --json -- scripts/verify-stack.sh
```

Outside Rex, run `scripts/verify-stack.sh` with `run_in_background`. Then wait until
`.verify/env` exists (the first build can take a minute) and load it:

```sh
source .verify/env   # SIDENOTE_VERIFY_URL, SIDENOTE_VERIFY_KEY
```

If it doesn't come up, read the tab with `rex capture -b <block> --trim | tail -n 50` or the
background output. "Port … already in use" means another verify stack is running: reuse it.

## 3. Learn agent-browser

Once per session, read the guide that ships with the installed CLI, so commands match its
version:

```sh
agent-browser skills get core
```

If `agent-browser` is missing: `npm i -g agent-browser && agent-browser install`.

Use the session `sidenote-verify` on every command (`agent-browser --session sidenote-verify …`)
so you never drive a browser the user or another agent is using.

## 4. Sign in

The app keeps the owner key in `localStorage["sidenote.key"]`. Set it on the app's origin,
then load the page:

```sh
AB="agent-browser --session sidenote-verify"
$AB open "$SIDENOTE_VERIFY_URL/key"
$AB storage local set sidenote.key "$SIDENOTE_VERIFY_KEY"
$AB open "$SIDENOTE_VERIFY_URL/"
```

The seed includes an urgent entry, so the first Home load opens the urgent modal a moment
after the page renders. Unless the modal is what you're verifying, wait for it and close it:

```sh
$AB wait --text "Open entry"
$AB press Escape
```

Escape closes it without acting on the entry (it won't show again in this browser until
it's raised again). Open tabs update live over `/api/v1/live`: to check that a change
arrives without a reload, post as an agent with `curl` and snapshot again.

If you are verifying the sign-in screen itself, use the form on `/key` instead.

## 5. Exercise the change

Drive the flow the change affects, the way a person would: click, type, use the keyboard
shortcuts it adds. Work from `snapshot -i` and refs, and assert on what the snapshot shows
(text, states, counts), re-snapshotting after each action.

Routes: `/` (Today), `/days`, `/days/<YYYY-MM-DD>`, `/entries/<id>`, `/search`, `/agents`,
`/labels`, `/key`. The masthead (bottom tab bar on phones) and the `⌘K` palette reach the rest.

Check on every page you touch:

- `$AB errors` and `$AB console` show no errors or React warnings.
- A failed API call surfaces in the UI or in `$AB network requests --filter /api`.

For a visual change, screenshots are the evidence, so take them and look at them with Read:

- Light and dark: `$AB set media light` / `$AB set media dark`.
- Desktop (`$AB set viewport 1280 800`) and phone width (`$AB set viewport 390 844`):
  no horizontal scroll, nothing clipped or overlapping.
- Save them in the scratchpad directory and name them by page, theme and width
  (`today-dark-390.png`). Prefer viewport screenshots: `--full` stitches the page and
  draws fixed overlays (modals, the palette) only over the first screen.

The database resets each time the stack starts, so create, complete, snooze and delete
entries freely.

## 6. Report

Say what you exercised and what you saw, flow by flow, with the screenshot paths (full,
absolute). Name anything you couldn't verify and why, and don't call a flow verified if you
didn't drive it. Report bugs you hit, including ones the change didn't cause.

When you're done, close the browser with `$AB close`. Leave the stack running for the next
check unless the user wants it stopped (Ctrl-C in its tab, or kill the background task).
