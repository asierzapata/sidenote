# Sidenote Activity (Mac collector)

A menu-bar app plus a CLI that record where your attention goes and send **activity events** to
Sidenote. Design and contract: [`docs/activity.md`](../../docs/activity.md). This is milestone M2.

- `ActivityCore`: event model (encodes exactly the contract JSON), ULIDs, the SQLite outbox,
  thread resolution, the uploader, config.
- `sidenote-activity`: `hook` (Claude Code hook), `status`, `install-hooks --print`.
- `Sidenote Activity.app`: menu-bar app (`LSUIElement`) collecting focus, presence and triggers.

Privacy: no window titles, URLs, banner text or message text is ever read into an event. The only
free text is the Rex session name.

## Build

```sh
cd apps/mac
swift build          # debug
swift test           # Swift Testing; spawns the built CLI, talks only to a local URLProtocol stub
scripts/build-app.sh # release build -> dist/Sidenote Activity.app (CLI inside Contents/MacOS), ad-hoc signed
```

Requires macOS 15+ and the Swift 6.2+ toolchain. Ad-hoc signing is expected until there is a paid
developer account; on first launch use right-click > Open if Gatekeeper complains. Copy the app to
`/Applications` and open it once: it registers itself as a login item (check `activity.log` for
`login item`; if it says approval is needed, allow it in System Settings > General > Login Items).

## Config

`~/.config/sidenote-activity/config.json`, mode `0600` (the loader refuses anything group- or
world-readable):

```json
{ "url": "https://sidenote.example.com", "token": "<agent token>" }
```

```sh
chmod 600 ~/.config/sidenote-activity/config.json
```

The token is an ordinary Sidenote agent token (for example the `time-tracker` agent). The app
re-reads the file on every upload, so edits apply without a restart. Without a config, events
still queue locally.

Data lives in `~/Library/Application Support/Sidenote Activity/`: `outbox.sqlite` (WAL) and
`activity.log`. Rows leave the outbox only after a 2xx. A 400 moves that batch to a quarantine
table and logs the server's reason, so one bad batch does not block the queue.
`sidenote-activity status` shows pending/quarantined counts and the last upload.

## Claude Code hooks

```sh
CLI="/Applications/Sidenote Activity.app/Contents/MacOS/sidenote-activity"
"$CLI" install-hooks --print
```

This only prints a JSON snippet. Merge its `hooks` into `~/.claude/settings.json` yourself
(`SessionStart`, `UserPromptSubmit`, `Notification`, `Stop`). The hook always exits 0, does no
network, appends one outbox row per event and takes about 20 ms (the first run after a while is
slower). Errors go to `activity.log`. Inside Rex the hook also records `REX_BLOCK`, so events carry
a `rex_block` ref and the app can map block to thread.

## Permissions

| Permission | Needed for | Without it |
|---|---|---|
| Accessibility (System Settings > Privacy & Security > Accessibility) | Notification triggers: observes the NotificationCenter process and classifies each banner as slack/claude/mail/calendar/other from non-text identifiers only | App works; the menu says so; no `trigger` events |
| Full Disk Access (System Settings > Privacy & Security > Full Disk Access) | Screen Time import: reads `~/Library/Application Support/Knowledge/knowledgeC.db` read-only for Mac, iPhone and iPad app sessions and bare website domains | App works; the menu says so; no Screen Time spans |

Nothing else is requested: focus uses `NSWorkspace`, idle time uses `CGEventSource`, lock and
sleep use system notifications.

## Menu

Status only: collecting or paused, missing permissions, outbox backlog, last upload or error,
Pause (30 min, 1 hour, until tomorrow 06:00), Quit.

## Rex

While Rex is running the app follows `rex events --all --json`. Rex has no focus event, so each
`session_view_changed` triggers a `session.view` read; the active window's focused block gives the
block id, and the block's foreground cwd gives the thread. Focus events carry the block only while
Rex is frontmost.

Rex does not say which session a client displays, so with Accessibility the app reads the title of
Rex's focused window (on Rex activation and on focused-window or title changes, via an AXObserver)
and matches it against the session labels from `rex ls --json` (exact label, `... - label` suffix,
then contained; the longest label wins; ambiguity matches nothing). The title stays in memory: the
log records only whether it matched and the session id. Only the visible session emits focus.
Without Accessibility or a match it falls back to the most recently changed session.

## Stacks

`gh stack` keeps its catalog in `<git-common-dir>/gh-stack` (JSON, shared by all worktrees). It has
no stack name, so the thread's stack name is the bottom branch of the stack containing the current
branch. A branch outside any stack uses the branch name.

## Signing

`scripts/build-app.sh` signs with the `Sidenote Activity Dev` identity from the login keychain when it exists (a local self-signed code-signing certificate), so the Accessibility grant survives rebuilds. Without it the build falls back to ad-hoc signing, and every rebuild needs the grant again. Set `SIDENOTE_SIGN_IDENTITY` to use another identity, such as a Developer ID once there's a paid account.
