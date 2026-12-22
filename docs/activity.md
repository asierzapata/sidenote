# Activity: where my attention goes

A Mac app watches where my attention goes during the day and sends **activity events** to Sidenote. Sidenote derives **visits** from them and serves them to agents over the API and MCP. The daily brief reads them and writes two or three lines, plus Observations about patterns over weeks. A live timeline page comes in v2.

The goal is objective facts about three things: where my time goes (per thread), what breaks my focus (interruptions), and how I switch between parallel agent sessions on my own (polling). My subjective sense of the first two is biased and of the third it's useless.

"Activity event" is always the full name. Sidenote already has *events* (the history of an entry), and the two never share a table, a route or a type name.

## Vocabulary

- **Thread**: one unit of work. A git worktree plus its PR stack (`gh stack`), or plus its branch when the branch isn't in a stack. Two agent sessions on the same thread are one thread. Switching branch inside a worktree starts a new thread unless both branches are in the same stack. Key format: `<repo>/<worktree-dir>@stack:<stack-name>` or `<repo>/<worktree-dir>@<branch>`, lowercased. Non-git work has no thread.
- **Surface**: what has the screen: an app, plus a ref inside it when known (a Rex block, a Claude Code session, a PR number).
- **Visit**: a stretch of attention on one thread, or on one surface when there's no thread.
- **Session**: one agent session, the Claude session uuid (`agent_session`). A thread can have several. An agent state with no `agent_session` counts as one session per thread. A session is live from its first `agent_state` until it ends: `ended`, or no activity event carrying its `agent_session` for `STALE_AFTER` (12 h), which ends it at its last event plus 12 h. (A session with no `agent_session` has no events to watch, so it never goes stale.)
- **Asked**: any live session of the thread changed to waiting for me (`waiting_input`, `waiting_permission`, `done`) since my previous visit to that thread ended. A session that ends stops counting.
- **Acted**: during the visit I submitted a prompt, granted a permission or committed on that thread.
- **Quadrant** of a thread visit: asked + acted = **orchestration**, asked + not acted = **deferral**, not asked + acted = **self-directed**, not asked + not acted = **polling**.
- **Triggered**: a `trigger` activity event that matches the visit's destination arrived in the 30 s before the visit started (a Slack notification, then Slack). A triggered switch away from a thread is an **interruption**.
- **Glance**: a visit shorter than 10 s with no action.
- **Waiting on me**: time a thread spent asked and not yet visited, counting only while my presence is `active`. Time while I'm idle, locked, asleep or paused doesn't count, and it resumes when I'm back. It stops when I visit the thread or when its last waiting session ends.

## Privacy line

Raw signals (window titles, full URLs, message text) never leave the Mac. The schema has **no free-text field** except the Rex session name, which I write myself. `ref` accepts only identifiers that match known patterns. The server rejects anything else, so the line is enforced by the contract, not by the collector's good behaviour.

## Who owns what

| State | Writer | Store |
|---|---|---|
| Activity events, local outbox | Mac app and the hook CLI (both append; SQLite WAL) | `~/Library/Application Support/Sidenote Activity/outbox.sqlite` |
| Thread resolution (cwd → key) | Mac side only: it's the only side that can run git | sent on every activity event as `thread` |
| Activity events, stored | Sidenote ingest, append-only | `activity_events` |
| Threads | Sidenote ingest, upsert by key | `activity_threads` |
| Visits, quadrants, metrics | Nobody stores them: derived on read by one pure function | none |

Rule constants (30 s trigger window, 10 s glance, and so on) live in one place in the Rust derivation module. Changing a rule recomputes all history.

## Ingest contract

`POST /api/v1/activity/events`, agent token (the Mac app is an ordinary Sidenote agent, for example `time-tracker`).

```json
{
  "threads": [
    { "key": "edpuzzle-web/edpuzzle-web-search-ranking@stack:search-v2",
      "repo": "edpuzzle-web", "worktree": "edpuzzle-web-search-ranking",
      "branch": "search-ranking-3", "stack": "search-v2",
      "rex_session": "search-ranking" }
  ],
  "events": [
    { "id": "01JF…", "at": "2026-12-09T09:14:03.120Z", "kind": "focus",
      "thread": "edpuzzle-web/edpuzzle-web-search-ranking@stack:search-v2",
      "surface": { "app": "com.rex.app", "category": "terminal", "ref": { "type": "rex_block", "id": "block:01a2…" } } }
  ]
}
```

Activity event fields:

| Field | Values |
|---|---|
| `id` | ULID generated on the Mac. Idempotency key |
| `at` | UTC RFC 3339 with milliseconds, like every Sidenote timestamp |
| `kind` | `focus`, `presence`, `agent_state`, `action`, `trigger` |
| `thread` | thread key or null. Must be in this batch's `threads` or already known |
| `surface` | `{ app: bundle id, category: terminal\|browser\|comms\|editor\|other, ref: null \| {type, id} }`. Required for `focus`, optional otherwise |
| `ref.type` | `rex_block` (`block:<uuid>`), `claude_session` (uuid), `pr` (`<owner>/<repo>#<n>`) |
| `state` | by kind. `presence`: `active`, `idle`, `locked`, `asleep`, `paused`. `agent_state`: `running`, `waiting_input`, `waiting_permission`, `done`, `ended` (the session is closed). `action`: `prompt_submitted`, `permission_granted`, `commit`. `trigger`: `notification:slack`, `notification:claude`, `notification:mail`, `notification:calendar`, `notification:other`. `focus`: absent |
| `agent_session` | Claude session uuid, on `agent_state` and `action` from hooks. Optional |

Rules:
- The whole batch is one transaction. Any invalid activity event or thread rejects the batch with 400 and says which item and why. Unknown kinds, states, categories or ref types are invalid: the Mac app and the server ship together from this repo.
- Duplicate `id` is ignored (`INSERT OR IGNORE`), so a resend is safe. The response reports `accepted` and `duplicates`.
- Activity events may arrive late and out of order. Derivation sorts by `at`.
- Maximum 1000 activity events per batch.
- Each successful ingest publishes a live update (`src/live.rs`) so a future page can refresh.

## Deriving visits

One pure function: activity events for a time range (plus the latest state before the range) → visits. In order:

1. **Attention timeline.** A `focus` sets what has the screen. A `presence` other than `active` ends the current visit. Attention resumes only at the next `focus` (the Mac sends one on wake, unlock and unpause).
2. **Visits.** Consecutive focus spans with the same identity merge. Identity is the thread when present, otherwise `app` + `ref`. A visit under 2 s with no action is **transit** (`TRANSIT_BELOW`): the screen passed through on the way somewhere else, as when switching spaces past an app or pressing the wrong space shortcut. It isn't a visit: its time goes to the visit before, which joins the next one when that's the same place. The visit still going at the end of the read stays, since it may only have just begun.
3. **Asked** for thread visits, as defined above, from `agent_state` per session. Sessions that are stale are ended first (`STALE_AFTER`, in the rules module with the other constants).
4. **Acted**: any `action` on the visit's thread between its start and end.
5. **Triggered**: the most recent `trigger` in the 30 s before the start whose source matches the destination (`notification:claude` → a thread or `claude.ai`, `notification:slack` → the Slack app or category `comms`, and so on).
6. **Glance**: duration < 10 s and not acted.
7. **Waiting on me** per thread: from the moment it became asked until the start of my next visit to it, or until its last unseen session ends, minus the time my presence wasn't `active`, clipped to the range.
8. **Concurrency** at any moment: threads with at least one live session, that is, running or waiting (`waiting_input`, `waiting_permission`) and not ended. A `done` session is finished and doesn't count. Two live sessions on one thread count once.

Days are calendar days in my timezone (`settings::timezone`).

## Reading it

API (owner or agent token) and MCP tools with the same shapes:

- `GET /api/v1/activity/visits?from&to&thread` → `activity_visits`: visits with thread, surface, start, end, quadrant, glance, triggered_by, acted actions. The response also carries `waits` (when each thread waited on me, while I was at the machine), `away` (when I was idle, locked, asleep or paused) and `runs` (when each thread had an agent running), each as `start`/`end` spans cut to the range; `thread` narrows `waits` and `runs`, not `away`.
- `GET /api/v1/activity/metrics?from&to&group_by=day|thread|hour` → `activity_metrics`: per group, active time, visits by quadrant, glances, interruptions, switches (a visit somewhere else within a minute of the last one ending), waiting-on-me total and worst, peak and mean concurrency, longest uninterrupted span on one thread, unexplained-away time (idle that isn't paused).
- `GET /api/v1/activity/threads` → `activity_threads`: key to repo, worktree, branch, stack, Rex session, and the Context project label whose repo matches when one does.
- `POST /api/v1/activity/screen-time` and `GET /api/v1/activity/screen-time?from&to&device` → `activity_screen_time`: app usage and bare website domains imported from macOS's local Screen Time database (`knowledgeC.db`) across synced devices (`mac`, `iphone`, `ipad`, `other`). Kept in `screen_time_spans` separate from `activity_events` so overlapping devices count independently without polluting Mac focus/interruption derivation. Only bundle ids and bare hostnames (no paths or query strings) are accepted.

Every number comes from Sidenote's derivation, never from an agent's arithmetic.

## The Mac side (`apps/mac/`)

A Swift package with three targets:

- **ActivityCore**: the activity event model (mirrors the contract), the outbox (SQLite, WAL), thread resolution (cwd → worktree root, repo, branch, stack), ULIDs, the uploader.
- **sidenote-activity** CLI: `sidenote-activity hook` reads a Claude Code hook payload on stdin and appends to the outbox. `UserPromptSubmit` → `action: prompt_submitted` (and `agent_state: running`); `SessionStart` emits nothing, since starting a session is not acting on it, `Notification` → `agent_state: waiting_permission` or `waiting_input`, `Stop` → `agent_state: done`, `SessionEnd` → `agent_state: ended`. It records `REX_BLOCK` from its environment so the app can map Rex blocks to threads. It must never block or fail Claude: errors are swallowed and logged, and it finishes in well under 100 ms.
- **Sidenote Activity.app**: a menu-bar app (`LSUIElement`). It collects `focus` from `NSWorkspace` activation and, when Rex is in front, from `rex events` focus changes for the session whose label matches the Rex window title (read through Accessibility, in memory only; without it, the most recently changed session), and when the Claude desktop app is in front, from the Claude Code session it shows: the app keeps one file per session under `~/Library/Application Support/Claude/claude-code-sessions/` and stamps `lastFocusedAt` when one is selected, so the latest stamp is the session on screen (polled every second while the app is in front; only the session uuid and folder are read). Its focus carries a `claude_session` ref and the thread of that folder. That format is the desktop app's private one: if it changes, focus falls back to the bare app; `presence` from idle time (idle after 120 s), lock, sleep and its own Pause; `trigger` from notification banners through Accessibility (optional: without permission there are no triggers); `commit` from a git hook is out of scope for v1. It registers itself as a login item on launch, so a reboot doesn't end collection. It uploads the outbox every 30 s and deletes rows only after a 2xx. Its menu shows only status: collecting or paused, missing permissions, outbox backlog, last upload, and Pause for 30 min, 1 h or until tomorrow.

Config: `~/.config/sidenote-activity/config.json` (mode 0600) with the Sidenote URL and the agent token.

## Milestones

| # | Milestone | Proves |
|---|---|---|
| M1 | Sidenote: migration, ingest, derivation, API and MCP tools, tested with synthetic activity event streams | the rules, before any real data |
| M2 | Mac: ActivityCore, hook CLI, menu-bar app, outbox and uploader | the local half (about half of my agent work), measured |
| M3 | The daily brief reads `activity_metrics` and `activity_visits`, writes its lines and Observations | value arrives |
| M4 | Safari Web Extension for `claude.ai/code`, GitHub and domains (needs the paid Apple developer account) | the cloud half |
| v2 | Live timeline page in Sidenote | exploring it myself |

Until M4, cloud sessions appear only as Safari on `claude.ai`, so parallel-agent metrics see about half of the agent work and undercount polling.

## Not in v1

Calendar (the brief matches meetings itself), live stats or nudges, typing counts, phone, the timeline page.
