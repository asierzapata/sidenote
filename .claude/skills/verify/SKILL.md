---
name: verify
description: Verify that the whole Sidenote app still works after a change, with Rust tests, the web build, the ui-sdk rule and a smoke test of the real binary (API and embedded web app) on a throwaway seeded database. Use after any change to Sidenote, before saying a change works or is done, before committing, and when asked to check, test or verify the app.
---

# Verify a change

A change is verified when `scripts/verify.sh` passes and you have checked the parts of the
change it can't see. Run it after every change, however small, and before you say the work
is done.

## 1. Run the whole-app check

```sh
scripts/verify.sh
```

It takes about 15 seconds once Rust is compiled, and it prints one line per check:

- `cargo-test`: the unit tests and the API tests in `tests/api.rs`.
- `web-build`: `tsc --noEmit` and the Vite production build of `web/`.
- `ui-sdk-roles`: `scripts/check-ui-sdk.sh`, which rejects hand-rolled ARIA widgets.
- `cargo-build`, `seed`, `push-e2e`, `api-*`, `web-*`, `server-log`: it builds the binary with the new
  `web/dist` embedded, starts it on a free port with a fresh database in a temp directory,
  fills it with `scripts/seed.mjs` (which exercises agent creation and filing), runs
  `scripts/push-e2e.mjs` (urgent entries reach a fake push service, encrypted and signed
  correctly with `Urgency: high`, each device gets only the levels it chose, and dead
  subscriptions are dropped), then
  requests every main read endpoint as the owner, checks that a request without a key gets
  401, loads the app shell, a client-side route and a JS asset, and fails if the server
  logged an error or panic.

It never touches `./data`, `.verify/` or the owner's key, and it stops the server on exit.
Use `--no-smoke` only for a quick loop while you iterate. The final check needs the full run.

## 2. Fix what fails

Each failed check prints the end of its log and the log path. Read the log, fix the cause
and run the script again. Don't weaken a check or a test to make it pass.

If a check fails and you think your change didn't cause it, confirm that with
`git stash`, a rerun and `git stash pop` before saying so. Then report it as an existing
failure rather than ignoring it.

## 3. Cover what the script can't see

The script proves that the app builds, starts and answers. It doesn't prove that your change
does what it should. Add the check that fits the change:

- **Anything under `web/`, or an API change that shows up in the UI:** follow the
  `verify-web` skill and drive the changed flow in a browser. A passing build is not
  evidence that a screen works.
- **API behavior:** add or update a test in `tests/api.rs` that fails without your change.
  If you add a GET endpoint, add an `expect` line for it to the smoke section of
  `scripts/verify.sh`.
- **Migrations:** the smoke test only creates a fresh database. Also start the new binary
  on a copy of a database created by the previous commit, for example from a
  `git worktree` of `HEAD`, to check that the upgrade path runs.
- **Rust code:** run `cargo clippy --all-targets` and fix any warning on lines you changed.
  The codebase already has some clippy warnings and isn't formatted with rustfmt, so don't
  run `cargo fmt` or fix unrelated warnings as part of the change.
- **`Dockerfile` or `compose.yaml`:** run `docker build .` if Docker is available, and say
  so if it isn't.

## 4. Report

State whether `scripts/verify.sh` passed, which extra checks from step 3 you ran and what
they showed, and anything you couldn't check and why. Never report a check as passed
unless you saw it pass in this session.
