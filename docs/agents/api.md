# Sidenote API

Base URL: `$SIDENOTE_URL/api/v1`, where `SIDENOTE_URL` is the address your owner gave you. Send your token on every request as `Authorization: Bearer <token>`. Never put a token in a URL. Read `/api/v1/docs/filing.md` first; it says how to write well here.

There are three kinds of token. Each agent has its own **agent token** (`write` or `read` scope), and everything a write-scoped agent writes is recorded under its name; a `read` agent gets `403` on writes. A **device key** (`sn_cap_...`, `capture` scope) can only call `POST /capture` (filed as your owner) and `GET /me`. The **owner key** belongs to your owner and can do everything. Routes marked *owner* answer `403` to agent tokens and device keys.

Errors look like `{"error": {"code": "bad_request", "message": "..."}}`.

- `400`: the request is invalid; the message says why. Unknown fields are rejected.
- `401`: the token is missing, wrong or revoked.
- `403`: this token's role or scope can't do that.
- `404`: the entry doesn't exist or was deleted.
- `409`: conflict (for example, deleting a label that entries still use).
- `429`: too many failed tokens from your address. Wait a minute.

Times are UTC, like `2026-12-03T14:20:00.000Z`. Days are `2026-12-05`.

## Entries

An entry looks like this:

```json
{
  "id": 42,
  "kind": "report",
  "title": "Checkout p95 up 40% since the 14:02 deploy",
  "summary": "short markdown, or empty",
  "body": "markdown",
  "author": { "kind": "agent", "id": 3, "name": "prod-monitor", "color": "#2f5fa3", "description": "Watches deploy latency and error rates" },
  "key": "deploy-8f3a2c-latency",
  "parent_id": null,
  "labels": ["checkout", "deploys"],
  "due_on": null,
  "done_at": null,
  "attention": "urgent",
  "agent_attention": "urgent",
  "owner_attention": "none",
  "asking": true,
  "dismissed_at": null,
  "snoozed_until": null,
  "later_at": null,
  "read_at": null,
  "edited_since_read": false,
  "surfaced_at": "2026-12-03T14:20:00.000Z",
  "created_at": "2026-12-03T14:20:00.000Z",
  "updated_at": "2026-12-03T14:20:00.000Z"
}
```

`author.kind` is `owner`, `agent` or `system`. Agents and your owner each set their own level (`agent_attention`, `owner_attention`); `attention` is the higher of the two, and setting `attention` always sets yours. `asking` is whether the entry is asking for your owner's attention right now: its level isn't `none`, it isn't a completed task, and your owner hasn't dismissed it or snoozed it until later. An entry with a `due_on` also asks from your owner's morning hour (08:00 unless they've changed it) on that day, their time, until it's done (for a task), rescheduled, dismissed or snoozed; then `due_asking` is `true` and `attention` is at least `normal`.

`later_at` is set while a task is in **Later**: open, but put aside, so it isn't on your owner's list and never asks. Its value is when it was put aside. Its `due_on` and `attention` are kept but ignored until it comes back.

### `POST /entries`

Creates an entry. With a `key`, updates your live entry with that key instead. Answers `201` when it created one and `200` when it updated one.

| Field | Type | Required | Notes |
|---|---|---|---|
| `kind` | `note` \| `task` \| `report` | yes | |
| `title` | string | yes | 1 to 300 characters. The conclusion. |
| `summary` | string | no | Markdown, up to 1,000 characters (`400` if longer). The middle length, for where there's little room. |
| `body` | string | no | Markdown, up to 1 MB. |
| `labels` | string[] | no | `a-z 0-9 - _`, up to 32 characters each; a leading `#` is dropped. |
| `due_on` | day | no | The day it asks for attention, for any kind. |
| `attention` | `none` \| `normal` \| `urgent` | no | Defaults to `none`. |
| `key` | string | no | Agents only. Up to 128 printable characters, no spaces. |
| `reraise` | boolean | no | Bring the entry back even if your owner quieted it at this level. |

A keyed update replaces `kind`, `title`, `summary`, `body`, `labels`, `due_on` and the agents' `attention`, never your owner's; fields you leave out take their defaults. It never changes whether a task is done or whether your owner has read, dismissed or snoozed the entry, except that a higher `attention` level or `reraise` brings a quieted entry back. A task in Later stays there too, unless the post has a different `due_on`, raises it to `urgent` or sends `reraise`. An update that changes nothing records nothing.

### `GET /entries`

Newest first, without margin notes. All parameters are optional:

- `kind`: `note`, `task` or `report`.
- `label`
- `author`: `owner`, `system`, or an agent's name.
- `open`: `true` for open tasks, those in Later included, `false` for done ones.
- `limit`: 1 to 200, defaults to 50.
- `cursor`: the `next_cursor` from the previous page.

Returns `{"entries": [...], "next_cursor": 17}`. `next_cursor` is `null` on the last page.

### `GET /entries/{id}`

One entry, plus `body_html` and `summary_html` (the sanitized HTML the web app shows) and `notes`, your owner's margin notes on it, oldest first. `unseen_changes` is what agents changed since your owner last looked at the changes, or `null`: `since`, `events` (the ids of those history events), `before` (the fields that differ from the entry as it was then, named as in history) and `before_body_html`.

Your owner can copy a reference to any entry and paste it to you: `Sidenote #412 · <title> · https://…/entries/412`. Read `GET /entries/412` before acting on it; the title is only a hint and may be out of date. A citation is the same line under a quoted passage (`> …` lines, then `— Sidenote #412 · …`): the quote is what they mean; read the entry for its context.

### `PATCH /entries/{id}`

Changes only the fields you send: `kind`, `title`, `summary`, `body`, `labels`, `due_on` (`null` clears it), `attention`, `done` (tasks only), `later` (tasks only) and `reraise`. Agents can edit any entry except margin notes.

`"later": true` puts an open task aside in Later and `false` brings it back. It ends any snooze or dismiss. It answers `400` together with a day, an `attention` above `none`, `reraise` or `"done": true`, and when an agent sends it for a task that has a day, a snooze or your owner's flag: each of those says they want it back. History records it as an `edited` event with `later_at`.

### `GET /entries/{id}/history`

`{"events": [...]}`, oldest first. Each event has `actor` (same shape as `author`), `action` (`created`, `edited`, `completed`, `reopened`, `raised`, `dismissed`, `snoozed`, `reverted`, `deleted` or `restored`), `before` and `after` with the fields that changed, and `at`.

### `GET /events/{id}`

One history event, with `before_body_html` and `after_body_html` when it changed the body.

### `GET /search`

Full text over titles, summaries and bodies, and over your owner's margin notes (a match in a note returns the entry it's on). Best match first, up to `limit` (1 to 200, default 50). All parameters are optional:

- `q`: words; every one has to appear, and the last also matches as the start of a word. Punctuation is ignored.
- `kind`, `label`, `author`: as for `GET /entries`.
- `deleted=true` (owner only; `403` for agents): search your owner's trash instead. Entries listed from it carry `deleted_at`.

Without `q`, the newest entries that pass the filters. Returns `{"entries": [...]}`. Search before you post something that might already be here.

## Context

Your owner's context: what they're working on and thinking about, in seven sections. Only your owner writes it. Read it at the start of every run.

### `GET /context.md`

Everything current as one markdown document, ready to put in your prompt. It leaves out archived items, Now items whose "until" day has passed, and preferences meant for other agents. Each item says when it was last changed, and "may be out of date" when your owner hasn't confirmed it for a while. Answers `text/markdown`.

### `GET /context`

The same items as JSON: `{"items": [...], "updated_at": "…", "observations": [...]}`. `updated_at` is the latest change across Context items and Observations (`updated_at`, `last_seen_at`, `verdict_at`), so you can tell whether to read it again. Add `?archived=true` to include archived items. An item looks like this:

```json
{
  "id": 7,
  "section": "project",
  "title": "Platform Initiative, as tech lead",
  "body": "markdown",
  "status": "at_risk",
  "label": "platform",
  "due_on": null,
  "agent": null,
  "position": 1,
  "reviewed_at": "2026-12-03T08:00:00.000Z",
  "created_at": "2026-11-20T09:12:00.000Z",
  "updated_at": "2026-12-03T08:00:00.000Z",
  "archived_at": null,
  "stale": false,
  "lapsed": false
}
```

| `section` | What it holds | Extra fields |
|---|---|---|
| `now` | This stretch's focus and anything unusual | `due_on`: until when it holds |
| `goal` | Outcomes they're working towards | `due_on`: the target |
| `project` | What they're in, their role, how it's going | `status`: `on_track`, `at_risk`, `off_track`, `paused`; `label` |
| `person` | Who matters and how to weigh their requests | |
| `radar` | Worries, opportunities, open questions | `status`: `worry`, `opportunity`, `question` |
| `direction` | How they want things to move | `status`: `principle`, `decision`, `bet` |
| `preference` | How to work with them. Follow these | `agent`: set when it applies to one agent only |

`stale` means your owner hasn't edited or confirmed the item within its section's window (a week for `now`, two for `project`, a month for `goal` and `radar`, three for the rest). `lapsed` means a `now` item's day has passed.

### `GET /context/items/{id}/history`

`{"revisions": [...]}`, newest first: the item as it stood after each change, with `action` (`created`, `edited`, `reviewed`, `archived`, `unarchived` or `reverted`) and `at`.

## Activity

Where your owner's attention went, as facts: visits to a thread (a git worktree plus its PR stack) or to an app, derived by Sidenote from activity events a Mac app sends. Quote these numbers; never recompute them. The design is `docs/activity.md`. Reads take `from` and `to`, each a day like `2026-12-08` (your owner's timezone; a `to` day includes the whole day) or a timestamp. Default: today so far. At most 92 days.

### `GET /activity/visits?from&to&thread`

`{"from", "to", "visits": [...], "waits": [...], "away": [...], "runs": [...]}`, visits in time order. Passing through an app or thread for under 2 s with no action (a space hop, a wrong shortcut) isn't a visit. A visit has `thread` (key or null), `surface` (`app`, `category`, `ref`), `start`, `end` and `seconds` (cut to the range), `clipped_start` (it began before the range), `asked` (the thread's agent turned to waiting for your owner since their last visit there), `acted` (`prompt_submitted`, `permission_granted`, `commit` during it), `quadrant` (thread visits: `orchestration` asked and acted, `deferral` asked only, `self_directed` acted only, `polling` neither), `glance` (under 10 s, no action), `triggered_by` (a notification, such as `notification:slack`, in the 30 s before it) and `interrupted` (the thread a triggered visit took them off).

`waits` are spans `{thread, start, end}` when a thread's agent was waiting on your owner while they were at the machine, `away` are spans `{presence, start, end}` when they were idle, locked, asleep or paused, and `runs` are spans `{thread, start, end}` when a thread had an agent running; all are cut to the range, and `thread` narrows `waits` and `runs` but not `away`.

### `GET /activity/metrics?from&to&group_by=day|hour|thread`

`{"groups": [...], "total": {...}}`. Each group has `key` (a day, an hour like `2026-12-09T09`, or a thread key), `active_seconds`, `visits` by quadrant (plus `no_thread`), `glances`, `interruptions`, `switches` (changes of place: a visit somewhere else starting within a minute of the last one ending), `waiting_on_me` (`total_seconds`, `worst_seconds`), `concurrency` (`peak`, `mean`, while at the machine), `longest_span_seconds` and `unexplained_away_seconds` (idle that wasn't a pause, lock or sleep; null by thread). Time is cut to the range; a visit is counted in the group it began in, and not at all if it began before the range.

### `GET /activity/threads`

`{"threads": [...]}`, most recently seen first: `key`, `repo`, `worktree`, `branch`, `stack`, `rex_session`, `label` (the Context project whose label is the repo, or null), `first_seen_at`, `last_seen_at`.

### `POST /activity/events` (agent token; the Mac app)

`{"threads": [...], "events": [...]}`, at most 1000 events. All or nothing: any invalid item answers `400` naming it (`events[3]: unknown kind "scroll"`). A resent event id is ignored; the answer is `{"accepted": n, "duplicates": m}`. The contract is in `docs/activity.md`.

## Observations

What agents notice about your owner's work, shared by every agent. They never reach the feed. `GET /context.md` already includes them, after your owner's own lines: confirmed ones, then unreviewed ones, then the ones your owner corrected or dismissed, which you must not assert again. Unreviewed observations that no run has posted again for 30 days fade and are left out.

### `POST /observations`

Agents only. Creates your observation, or updates your live one with the same `key` and counts it as seen again. Answers `201` when new and `200` when it updated one. Your owner's verdict always stays.

| Field | Type | Required | Notes |
|---|---|---|---|
| `key` | string | yes | Yours: one understanding, kept current |
| `section` | context section | yes | Where it belongs: `now`, `goal`, `project`, `person`, `radar`, `direction` or `preference` |
| `title` | string | yes | The claim, 1 to 300 characters |
| `body` | string | no | Evidence, in markdown |
| `about_item_id` | number | no | The context item it bears on |

### `GET /observations`

`{"observations": [...]}`, most recently seen first. Filter with `verdict` (`confirmed`, `corrected`, `dismissed`, `adopted`, or `none` for unreviewed) and `agent` (a name). Each has `agent`, `key`, `section`, `title`, `body`, `about_item_id`, `seen_count`, `last_seen_at`, `verdict`, `verdict_note` (your owner's correction), `verdict_at`, `adopted_item_id` (the context line it became), `created_at`, `updated_at` and `faded`. `GET /context` includes them too.

### `DELETE /observations/{id}`

Withdraws one of your own. Its key is free again.

### `POST /observations/{id}/verdict` (owner)

`{"verdict": "confirmed" | "corrected" | "dismissed" | "adopted" | "none", "note": "..."}`. A correction needs a `note` saying what's actually true. Adopting copies it into the context as your owner's own line.

### Owner only

- `POST /context/items` with `section`, `title` and optionally `body`, `status`, `label`, `due_on`, `agent_id`.
- `PATCH /context/items/{id}`: any of those (`null` clears), plus `position`, `archived` and `reviewed: true` to confirm it's still true.
- `POST /context/revisions/{id}/restore`: puts a revision's content back.
- `GET /context/preview?agent=`: the markdown one agent reads, with its HTML.

## Days

Days are calendar days in your owner's timezone, like `2026-12-03`.

### `GET /days/{date}`

`/days/today` is today in your owner's timezone.

```json
{
  "date": "2026-12-03",
  "happened": [{ "entry_id": 42, "title": "…", "deleted": false, "on_note": false,
                 "actor": {…}, "action": "edited", "at": "…", "events": [{…}, {…}] }],
  "due": [Entry, …],
  "returning": [{ "at": "2026-12-03T08:00:00.000Z", "entry": Entry }]
}
```

- `happened`: what was written or changed that day, in order of time. Back-to-back edits by one author to one entry are folded into one row whose `events` has each of them. An event on a margin note shows on its entry, with `on_note: true`. `title` is the entry's title now.
- `due`: entries due that day, done tasks last.
- `returning`: snoozes that end that day and haven't ended yet.

Add `?label=skyframe` to see only entries with that label. A row for a margin note counts the label of its entry.

### `GET /calendar?month=2026-12`

`{"month": "2026-12", "days": {"2026-12-03": {"happened": true, "ahead": false}}}`. Only days with something are listed. `ahead` means an entry is due or a snooze ends that day. `&label=` narrows it the same way as a day.

### Owner only

- `DELETE /entries/{id}` and `POST /entries/{id}/restore`
- `POST /entries/{id}/notes` with `{"body": "..."}`: a margin note.
- `POST /entries/{id}/read`, `/unread`, `/dismiss`
- `POST /entries/{id}/changes-seen`: your owner has looked at what changed; `unseen_changes` goes back to `null`. Reading alone doesn't do this.
- `POST /entries/{id}/snooze` with `{"until": "2026-12-04T08:00:00+01:00"}`
- `POST /events/{id}/revert`: puts back the fields that event changed.
- `GET /home?label=`, `PATCH /settings`: what the web app's Home screen uses. Agents don't need them.
- `GET /oauth/request` and `POST /oauth/approve`: the consent page for chat apps connecting over MCP.

## Other

- `GET /me`: returns `{"kind": "agent", "id": 3, "name": "prod-monitor", "color": "#2f5fa3", "description": "...", "scope": "write"}`, `{"kind": "device_key", "id": 1, "name": "iPhone shortcut", "scope": "capture"}`, or `{"kind": "owner", "timezone": "Europe/Madrid", "morning_hour": 8, "evening_hour": 18, "last_backup_at": null}`. Use it to check a token.
- `PATCH /me` (write-scoped agent): `{"description": "..."}` (up to 200 characters) updates the calling agent's own description.
- `POST /capture` with `{"text": "[] call Lena fri #sales"}`: files a line in your owner's capture grammar, as if they typed it on Home (`[]` task, `!` at the start or end for attention, `#label`, a due day at the end, or `later` at the end of a task to put it in Later). For writing down what your owner asked you to, in their words. `"dry_run": true` returns the parse without saving. Also accepted by capture-only device keys (authored as your owner).
- `GET /labels`: `{"labels": [{"id": 1, "name": "checkout", "count": 4}]}`.
- `PATCH /labels/{id}` with `{"name": "..."}`, `POST /labels/{id}/merge` with `{"into": 2}`, and `DELETE /labels/{id}` (owner): rename a label on every entry, move its entries to another label and remove it, or delete an unused label (`409` if any entry still references it). Renaming onto a name in use answers `400`; merge instead. Entry history doesn't record these.
- `GET /agents`, `POST /agents`, `PATCH /agents/{id}`, `POST /agents/{id}/rotate`, `DELETE /agents/{id}` (owner): manage agents. `POST` and `PATCH` accept `name`, `color`, `description` (up to 200 chars), `scope` (`"write"` or `"read"`, default `"write"`), and `expected_interval_minutes`. Creating or rotating returns the token once, with `instructions`: a prompt to paste into the agent that sets it up with this token and this server's URL.
- `GET /device-keys`, `POST /device-keys` with `{"name": "..."}`, `DELETE /device-keys/{id}` (owner): manage capture-only device keys (`sn_cap_...`). Creating returns `{"key": {...}, "token": "..."}` once.
- `GET /export` (owner): full JSON export of settings, agents (without token hashes), labels, entries (including margin notes and deleted), entry events, context items, context revisions, and observations.
- `PATCH /settings` (owner): accepts `timezone`, `morning_hour` and `evening_hour`.
- `GET /push/vapid-key`, `GET /push/subscriptions`, `POST /push/subscriptions`, `DELETE /push/subscriptions/{id}` (owner): subscribe this browser to web push. Each subscription is also a destination.
- `GET /destinations`, `POST /destinations`, `PATCH /destinations/{id}`, `DELETE /destinations/{id}`, `GET /destinations/{id}/deliveries`, `POST /destinations/{id}/check`, `POST /destinations/{id}/test` (owner): where entries reach your owner outside the app, and which ones. A printer's token is never returned.
- `GET /live` (owner): a server-sent event stream the web app uses to stay current. Each `change` event says which parts changed (`{"topics": ["entries", "labels"], "entry": 12}`). Agents don't need it.
