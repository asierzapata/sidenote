# Sidenote: design (v2)

Sidenote is a shared space for me and my agents. Agents write into it when they have something to tell me: a daily brief, a production alert after a merge, the result of a long investigation. I write into it whatever I have on my mind: a task, a one-line thought, a note in the margin of something an agent wrote. Both sides can read everything, and agents can update what's there, so my to-dos are something they can see and act on. It is never a way for me to answer or direct an agent. Agents notice shared state on their next run; I don't send them messages.

The first slice (commit `8053c39`) built something different: an inbox where agents filed items and I triaged them New → Read → Done. This document replaces that design. The server, auth, sanitizer, headers and deployment survive; the product model, schema and screens change.

## Design principles

- **One kind of entry.** A brief, an alert, a task and a quick note are the same thing with different fields. One API, one timeline, one permission model.
- **Agents are collaborators, history is the safety net.** Agents can edit anything. Every change is recorded with who made it, and I can revert any change in one click.
- **Never a way to answer agents.** No replies, no choices to pick, no "open in agent" links. Agents read shared state on their own schedule.
- **An inbox and a notification system.** Agents and I write entries in; destinations I configure send some of them out. Sidenote knows levels, labels and lengths, never what a "daily brief" is: that lives in the agent that writes it.
- **Calm.** Things that need me stand out; everything else waits quietly on its day. No unread counts, nothing to clear; the one badge is a red dot while something urgent waits.
- **Small on my side, big on theirs.** I jot one-liners. Agents can write pages. This is not a notes app.
- **Only what we write.** No mirrored calendars or synced mail. Agents read those sources themselves and write what matters here.

## Concepts

**Entry.** The unit of everything. It has a `kind` (`note`, `task`, `report`), a title, an optional summary, an optional markdown body, an author, optional labels and an optional due date. Tasks are also open or done.

**Three lengths.** The **title** is one line, for a notification. The **summary** is the middle one: short markdown, at most 1,000 characters, for a ticket or a message. The **body** is everything, for the app. The author writes each; Sidenote never shortens one into another, so an entry without a summary goes out as its title alone.

**Destination.** A place outside the app where entries reach me: a device that gets notifications, or the ticket printer. Each has a filter I set: a minimum level and, if I want, one label. The app itself isn't one; it always has everything.

**Author.** Either me (the owner), a named agent, or Sidenote itself (for system entries like "prod-monitor hasn't run in 3h"). Each agent has its own token, name and colour, created and revoked from the web UI. The author replaces the old `source` field: the token *is* the identity, so an agent can't post as another.

**Margin note.** A short note I attach to any entry: "pushing this to Thursday, need Q4 numbers first". Only I write them. Agents can read them, and the filing doc tells them notes are my thinking, never instructions. Stored as an entry with `parent_id` set.

**Attention.** An entry can ask for attention at level `normal` or `urgent`. Attention entries stand out in the feed with their actions on the card until I **dismiss** them, **snooze** them, or (for tasks) complete them. Urgent ones also open a modal in any open tab, and reach whichever destinations take them.

**Read.** Opening an entry marks it read. Only agent-written entries can be unread; mine are born read. Unread shows as a quiet dot, never as a count.

**Changes seen.** Separate from read: when I last acknowledged what others changed on an entry (`changes_seen_at`). Reading an entry with changes waiting leaves them waiting; reading one with nothing waiting moves the mark to now. "Got it" moves it to now. Like reading, it isn't history.

**Label.** A free-form tag like `skyframe` or `deploys`. Agents create labels freely; I can rename and merge them. Labels filter Home, Days and search.

**History.** Every change to an entry becomes an event with the actor, the action and the fields before and after. The timeline is these events. Revert applies an event's "before" as a new change by me.

**Chat agents.** Agents that live in a chat (Gemini, ChatGPT, claude.ai) can't hold a token or run curl, so they connect to `/mcp` with OAuth. Approving one in the web app makes it one of my agents, and from then on it's like any other. See [mcp.md](mcp.md).

**Context.** What I'm working on and thinking about, kept for my agents: my focus now, goals, projects (with health and a label), people, what's on my radar (worries, opportunities, open questions), the direction I want things to go, and how agents should work with me. Only I write it; every agent reads it on every run (`GET /context.md`) and uses it to decide what matters. Items go stale if I don't confirm them, and every change keeps a revision. The research and reasoning are in [context.md](context.md).

**Observation.** What an agent has noticed about my work: a claim with its evidence, kept by key so it evolves in one place and each run that sees it again counts. Observations never reach the feed. They sit inside Context's sections under my own lines, every agent reads all of them, and I confirm, correct, dismiss or adopt them. See [observations.md](observations.md).

**Later.** Where an open task waits without a day. It leaves Home and Days and never asks, but it's still open and agents see it. A new day, a snooze, my flag, or an agent raising it to `urgent` or re-raising it brings it back; the same task posted again doesn't. See [plans/later-tasks.md](plans/later-tasks.md).

**Day.** The way I navigate time. A past day shows what happened (its events). A future day shows what's due and the snoozed entries coming back. Today is Home.

## Screens

The clickable mock is the reference for all of this: https://claude.ai/artifact/BjjuR1uJxwPNcvLDY1nMt7 (desktop and iPhone). It was shaped by a Mobbin pass over Linear, Asana, Todoist, Amie, Reflect, Apple Journal, Coda, Plane and Vercel; the brief is in [mobbin-research-prompt.md](mobbin-research-prompt.md).

**Home** (today). The capture line, then **one feed** of today's entries as cards, newest first. A card that needs me carries a tinted band ("Needs you" in amber, "Urgent" in red) and its actions (Done, Snooze, Dismiss) right on the card; every other card is plain. Cards stay at their time and never jump to the top, so a small "Jump to what needs you" link scrolls to them. Dismissing or completing a card leaves it in the feed, quiet, marked dismissed or done. Snoozing only silences the ask: the card stays in the feed, quiet, marked "snoozed until 18:00", and asks again at that time (pushing if it was urgent) without moving from its place. The side column starts with **Now**: my Now items from Context, "Stale" in amber when I haven't confirmed one in a week, and, when Home is filtered by a project's label, that project with its health. Then **my tasks** (they're mine, not part of the feed), **Coming up** (the next few days' due items and snooze returns), and the agents with their last-seen times. On the iPhone, tasks become a collapsible "Your tasks" row above the feed, navigation is a three-tab bar (Home, Days, Agents) with a separate + button for capture, and snooze is a bottom sheet.

**Urgent alerts.** An urgent entry also opens a modal in any open Sidenote tab (Read it, Snooze 1 hour, Dismiss, Keep it in the feed), on top of the web push. The Home tab shows a red dot while something urgent is waiting and I'm elsewhere. That dot is the only badge in the app; there are no counts anywhere.

**Days.** A compact month grid in the side column: a filled dot for days where something happened, an amber ring for days with something due or coming back from snooze. A past day is a plain ordered list of what happened ("prod-monitor edited · 13:52"), with bursts of edits by one agent on one entry folded into "3 edits", and Revert on agent edits. A future day lists what's due and what comes back from snooze.

**Entry.** The body in New York at a readable measure, margin notes in a column beside it (below it on phones), and the entry's history with Revert on each change. If an agent changed it since I last looked, a strip says who changed what ("researcher changed the body and the labels"), with the non-body fields spelled out ("Labels +incident", "Due none → Mon, 7 Dec"). "Show changes" marks the changes inside the body: a bar in the gutter beside each changed block, added words tinted, removed words and blocks struck, and a "Change 1 of 3 ↑ ↓" navigator (`[` and `]`). The strip stays, across reloads and visits, until I press "Got it". Any body edit in the history can be shown in the body the same way, and Revert has an Undo.

**Agents.** One list: monogram in the agent's colour, name, what it does and when it runs, last seen. A missed run shows in amber ("Missed 07:00 · last seen yesterday"). Create an agent (name, colour, optional expected interval), see its token once with a "Copy agent instructions" prompt that sets the agent up (the server writes it, so every client hands out the same one), rotate or revoke it. The inspector shows a **scorecard** for the last 30 days: entries filed, how many I opened, how many I dismissed without opening (urgent ones too), its edits and how many of them I reverted. Agents never see it: if one is noisy, I steer it through Context's *Working with me*, not a number it can tune for.

**Context.** The Roster layout: seven sections down a hairline list, from what changes fastest (Now) to what changes slowest (Working with me), each item's health, kind, date or age in the gutter and "Stale" in amber when it needs a look. The inspector edits in place, confirms "Still true", reorders, archives and shows the item's history with Restore. "As agents read it" shows the exact markdown an agent gets, for every agent or one of them.

**Search.** Full text over entries and margin notes, filterable by label, kind and author. A **Deleted** scope searches the trash, where every deleted entry is kept for good, with Restore on each row.

**Snooze picker.** Four presets, each showing the exact time it resolves to (In 1 hour · 15:31, This evening · 18:00, Tomorrow morning · Fri 08:00, Next Monday · Mon 08:00) and "Pick a date and time…". A typed field ("fri 9am") is a later improvement. It acts on tap, with an Undo toast instead of a confirmation.

**Capture feedback.** As I type, the parsed parts show as chips under the line (Task, Needs you, #label, Due Fri 4 Dec), each removable.

**Unread** is a small ink dot and a heavier title. Colour carries one meaning each: amber is "needs you", red is urgent, each agent has its own hue, and nothing else is coloured.

## Capture

Capture has to take under three seconds, because it's the main way I write. Home has one line, focused with `n`. Enter saves; Shift+Enter adds a line, and lines after the first become the body. The text has a small grammar, parsed on the server so every client behaves the same:

| Text | Meaning |
|---|---|
| `[] call Lena` | A task. Without `[]` it's a note. |
| `… tomorrow`, `… fri`, `… 2026-12-10` at the end | Due date (resolved in my timezone). |
| `[] … later` at the end | Puts the task in Later. With `!` it's just a word. |
| `#skyframe` anywhere | Label (created if new). |
| `!` at the start, or alone at the end | Ask for attention (`normal`). |

My timezone is a setting (`PATCH /settings`), which the web app keeps in sync with the browser's. It decides what "today" and "fri" mean and where Home's day starts. My day hours (`morning_hour`, `evening_hour`, 0–23, morning first) are settings too, set in Preferences and returned by `GET /me`.

The web app is the capture client. A terminal command (`sn`) was planned and dropped (5 Dec 2026). An iOS Shortcut or a share target can come later if I miss capturing from elsewhere.

## Attention, snooze and push

The point of attention is that the prod monitor can actually reach me, without everything else shouting too.

Two different things are stored, and keeping them apart is what makes the rules simple. The **level** (`none`, `normal`, `urgent`) is what an entry deserves. Agents and I each set our own, stored apart (`attention` for agents, `owner_attention` for me), and the entry asks at the higher of the two (or at least `normal` while something due asks, see below). That way an agent's routine re-post can't undo a flag or a reminder I set, and my flag can't hide an agent's urgent. The **quieting** (dismissed, or snoozed until a time) is mine alone. An entry is **asking** when its level isn't `none`, it isn't a completed task, it isn't dismissed, and any snooze has passed. Asking is always derived, never stored.

```mermaid
stateDiagram-v2
    [*] --> Quiet: level none
    [*] --> Asking: level normal or urgent
    Quiet --> Asking: level set above none (surfaces now)
    Asking --> Dismissed: I dismiss (remembers the level, marks read)
    Asking --> Snoozed: I snooze until T (remembers the level)
    Quiet --> Snoozed: I snooze until T (level becomes normal: a reminder)
    Snoozed --> Asking: T passes (surfaces at T)
    Dismissed --> Asking: level raised above the remembered one, or reraise
    Snoozed --> Asking: level raised above the remembered one, or reraise
    Asking --> Quiet: task completed, or level set to none
```

**Re-raising.** An agent that refreshes an entry every few minutes must not undo my dismiss every few minutes. When I dismiss or snooze, the entry remembers the level it had (`quiet_level`). A later write breaks through only when its level is higher than that one, or when it sends `reraise: true`. So a monitor that flaps `normal` → `none` → `normal` stays dismissed, while `normal` → `urgent` comes back, even through a snooze, because production breaking beats my "later". Breaking through clears the dismiss and the snooze, marks the entry unread, and sets its surfaced time to now. Any other agent edit to an entry I've read just shows "edited since you read", which is derived from agent edit events after my `read_at`.

**Surfacing.** Every entry has a **surfaced time**: when it was created, and again whenever it starts asking (a level set above `none`, a break-through, or a snooze ending at T). Home's feed is everything that surfaced today plus anything still asking from earlier, ordered by surfaced time. A Tuesday entry snoozed until Thursday 08:00 appears in Thursday's feed at 08:00, labelled with its original day. A snooze ending is derived at read time (`max(surfaced_at, snoozed_until)` once `snoozed_until` has passed), so the feed is right even before the scheduler runs.

**Snooze** silences an entry's attention until a time; it never hides the entry. Presets: in 1 hour, this evening, tomorrow morning, next Monday morning, or a picked time. Morning and evening are my **day hours**, set in Preferences (08:00 and 18:00 until I change them). Snoozing an entry whose level is `none` works as a reminder: it sets my level to `normal`, and at that time it starts asking. The time must be in the future.

**Tasks in the feed.** All open tasks are in the side list, except those in Later. A task also appears in the feed only while it's asking.

**Due dates ask.** Any entry can have a day. On it, the entry (unless it's a done task) surfaces at my morning hour (08:00 unless I've changed it) and asks at level `normal`, like a snooze ending that morning. It keeps asking after that day until it's done, snoozed, dismissed or rescheduled.

**Quiet agents.** Every authenticated agent request updates that agent's `last_seen_at`. An agent can have an optional expected interval (24h for the brief, 1h for the monitor). If it misses it, Sidenote files a `normal` attention entry authored by Sidenote: "prod-monitor hasn't run in 3h". Agents without an interval only show their last-seen time.

A scheduler task in the server wakes every minute, and right after a write, to end snoozes, route what surfaced, send what's waiting, and check intervals. Its work is idempotent, so a restart that runs it twice changes nothing.

## Destinations

I manage them in Connections → Destinations. When an entry **surfaces** (it's new, it starts asking, or its snooze or its day comes), Sidenote compares it with every destination that is on, and creates one **delivery** for each whose filter takes it: the entry's level is at or above the filter's, and it carries the filter's label if there is one. What I write myself is sent only when it's urgent.

- **Turning one on never replays the past.** A destination receives what surfaces from then on. Changing its filter works the same way.
- **They don't wait for each other.** A printer that's off delays no notification, and each delivery keeps its own state and retries.
- **It has to still be true.** Right before sending, the entry is looked at again. If I dealt with it, or it surfaced again since, the delivery is dropped.
- **Problems show on the destination**: Working, Retrying, Needs you, Off. A refused token or a wrong address needs me, so Sidenote files one entry about it and stops trying until I change something. A computer that's asleep files nothing.

**Devices.** Web push, to the installed iPhone app and Mac Safari. A device can only be added from itself, in Preferences, and starts with urgent entries only. It gets the title. The server holds a VAPID key pair (made at `sidenote init`) and sends through each browser's push service. On iPhone it works only once the app is on the home screen. After a crash an uncertain push isn't sent again.

**Ticket printer.** Posts to the ticket service running on my Mac: the title, the summary, who it's from, and a QR code to the entry. Each entry prints once, however often it surfaces. After a crash the same ticket is sent again with the same idempotency key, so the service prints it once. A ticket that couldn't be sent within 4 hours is dropped, because old news isn't worth the paper. The address and token are mine alone: agents can't read or change them, and the token never appears in an answer, a log or the export. Changing the address asks for the token again, so it can't be sent somewhere new by mistake. Redirects aren't followed.

**The network.** The service is only on my Tailscale network. A small Tailscale container next to Sidenote offers an HTTP proxy that only the printer uses (`SIDENOTE_PRINTER_PROXY`); everything else goes out as before.

## Live updates

Open tabs stay current without a reload. The web app holds one server-sent event stream (`GET /live`, owner only) for as long as it's signed in. The stream carries no content, only what changed: a list of topics (`entries`, `agents`, `context`, `labels`, `settings`, `destinations`) and, when one entry changed, its id. The app refetches the queries those topics cover that are on screen and marks the rest stale. So an agent's post shows up in the feed, an urgent entry opens its modal in every tab, a dismiss on the phone clears the modal on the Mac, and an entry I'm reading shows "changed the body" the moment an agent edits it.

- **What publishes.** Every successful write through the API, except ones that change nothing (a capture preview, a keyed repost with the same content). The scheduler publishes when a snooze ends, a delivery changes state, or a quiet-agent note is filed or cleared. Reads never publish.
- **My own changes.** Each tab sends an id with its writes (`X-Sidenote-Client`) and the stream echoes it as `origin`. The tab that made a change already showed it in place, so it skips the echo and nothing moves under me.
- **Dropped connections.** The server sends a keep-alive comment every 20 s (well under Cloudflare's 100 s idle limit). The app reconnects with backoff when the stream ends, after 45 s of silence, and when the tab becomes visible or the network comes back; on reconnect it refetches whatever it loaded before the stream opened. If a tab falls behind the server's buffer it gets `resync` and refetches everything. Refetch on focus only happens while the stream is down.
- **Why a header and not `EventSource`.** `EventSource` can't send `Authorization`, and a key in the URL would land in logs, so the app reads the stream with `fetch`.
- **Not for agents.** Agents read shared state on their own schedule; the stream is mine.

## Who can do what

| Action | Me | Agent |
|---|---|---|
| Read entries, notes, history, days, search | yes | yes |
| Create entries (note, task, report), capture a line | yes | yes |
| Edit any entry, set labels, due date, attention | yes | yes |
| Complete or reopen tasks | yes | yes |
| Put a task in Later | yes | yes, unless it has a day, a snooze or my flag |
| Bring a task back from Later | yes | yes |
| Write or edit margin notes | yes | no |
| Dismiss, snooze, mark read or unread | yes | no |
| Delete, restore, revert | yes | no |
| Manage agents, rename or merge labels, destinations | yes | no |

Dismiss, snooze and read are about *my* attention, so they stay mine. Delete stays mine because it's the one action history can't make harmless in the moment.

## Updating what an agent already filed

An agent can send a `key` with a post. Posting the same key again from the same agent updates that entry instead of creating another, so retries are safe and an incident can evolve in one place. The brief uses `key: "2026-12-03"`; the monitor uses `key: "deploy-8f3a2c-latency"`. Without a key every post creates a new entry. Keys are scoped per agent, so two agents can't collide.

An agent editing an entry it didn't write uses `PATCH /entries/:id` with the id it read.

The contract of a keyed post, precisely:

- It **replaces** the content: `kind`, `title`, `summary`, `body`, `labels`, `due_on` and the agents' level. My own level stays. A field left out takes its default (empty summary and body, no labels, no due date, level `none`), so a post always describes the whole entry and posting it twice is the same as posting it once.
- It **never touches** `done_at`, `dismissed_at`, `snoozed_until`, `later_at` or `read_at` directly. Only the re-raise rule above can clear the quieting and the read mark. A task in Later also comes back when the post has a different day. The one exception: changing `kind` away from `task` drops `done_at`, because only tasks are done.
- A post that changes nothing writes no event and doesn't move `updated_at`. It still answers `200`.
- Only agents send `key`. The owner gets `400`; my entries don't need idempotent retries, and an owner key column would be a second namespace with no rule.
- Deleting an entry frees its key: the uniqueness only covers live entries, so a later post with that key creates a new entry. Restoring a deleted entry whose key a live entry now holds restores it without its key.

**Revert** is field-level. Reverting an event writes the fields in its `before` back as a new change by me (action `reverted`), and leaves any other field alone. A `created` event can't be reverted; deleting is how to undo it.

## Data model

One space, so there is no `space_id` anywhere. Dates are UTC RFC 3339; `due_on` is a calendar day in my timezone, which lives in `settings`.

```sql
settings(key PRIMARY KEY, value)  -- owner_key_hash, timezone, vapid_public, vapid_private

agents(id, name, color, token_hash UNIQUE, expected_interval_minutes NULL,
       last_seen_at NULL, created_at, revoked_at NULL)
UNIQUE INDEX ON agents(name) WHERE revoked_at IS NULL  -- a revoked agent's name can be reused

entries(id, kind CHECK(kind IN ('note','task','report')), title, summary, body,
        author_kind CHECK(author_kind IN ('owner','agent','system')), agent_id NULL,
        key NULL, parent_id NULL,          -- margin note: parent set, author owner, kind note
        due_on NULL, done_at NULL,         -- done_at only for tasks
        attention CHECK(attention IN ('none','normal','urgent')),        -- agents' level
        owner_attention CHECK(owner_attention IN ('none','normal','urgent')),  -- my level
        later_at NULL,                     -- set while a task is in Later
        dismissed_at NULL, snoozed_until NULL, quiet_level NULL, read_at NULL, changes_seen_at NULL,
        surfaced_at, created_at, updated_at, deleted_at NULL)
UNIQUE INDEX ON entries(agent_id, key) WHERE key IS NOT NULL AND deleted_at IS NULL

labels(id, name UNIQUE)
entry_labels(entry_id, label_id, PRIMARY KEY(entry_id, label_id))

entry_events(id, entry_id, actor_kind, agent_id NULL, action, before JSON, after JSON, at)

-- See migrations/015_destinations.sql for the columns.
destinations           -- one per place: channel, name, config, secret, on or off, its problem, when it last worked
destination_filters    -- what it takes: minimum level, optional label
push_subscriptions     -- a device's endpoint and keys; shares its destination's id
deliveries             -- one entry to one destination: state, attempts, error

search USING fts5(entry_id UNINDEXED, title, summary, body)  -- kept current by triggers
```

Every write to `entries` goes through one function in `src/entries.rs` that also appends the `entry_events` row in the same transaction, so history can't drift from the data.

The web client sees these shapes:

```ts
type Author =
  | { kind: "owner" }
  | { kind: "agent"; id: number; name: string; color: string }
  | { kind: "system" };

type Attention = "none" | "normal" | "urgent";

interface Entry {
  id: number;
  kind: "note" | "task" | "report";
  title: string;
  summary: string;          // short markdown, or empty
  body: string;             // markdown
  body_html?: string;       // sanitized, on the single-entry read
  author: Author;
  key: string | null;
  parent_id: number | null; // set on margin notes
  labels: string[];
  due_on: string | null;    // "2026-12-05"
  done_at: string | null;
  attention: Attention;     // the higher of the two below
  agent_attention: Attention;
  owner_attention: Attention;
  asking: boolean;          // derived: level, done, dismissed, snooze
  dismissed_at: string | null;
  snoozed_until: string | null;
  later_at: string | null;  // set while a task is in Later
  read_at: string | null;
  edited_since_read: boolean;
  surfaced_at: string;      // derived for an ended snooze
  created_at: string;
  updated_at: string;
}

interface EntryEvent {
  id: number;
  entry_id: number;
  actor: Author;
  action:
    | "created" | "edited" | "completed" | "reopened"
    | "raised" | "dismissed" | "snoozed" | "reverted"
    | "deleted" | "restored";
  before: Partial<Entry> | null;
  after: Partial<Entry> | null;
  at: string;
}

interface Agent {
  id: number;
  name: string;
  color: string;
  expected_interval_minutes: number | null;
  last_seen_at: string | null;
  quiet: boolean;           // missed its expected interval
}
```

Reads aren't events. They would bury the timeline under "you opened X".

## API (`/api/v1`, `Authorization: Bearer <token>`)

The token is either the owner key or an agent token. One extractor turns it into `Actor::Owner` or `Actor::Agent { id }`, updates `last_seen_at` for agents, and rejects revoked tokens with the same 401 as wrong ones.

```
GET    /me                              → { kind: "owner", timezone } | { kind: "agent", name }
POST   /entries                         create; with key, upsert per agent; 201 or 200
GET    /entries?label=&kind=&author=&open=&limit=&cursor=
GET    /entries/:id                     → entry + body_html + notes + labels + unseen_changes
PATCH  /entries/:id                     title, summary, body, kind, labels, due_on, attention, done, later
GET    /entries/:id/history             → EntryEvent[]
DELETE /entries/:id   POST /entries/:id/restore                       owner
POST   /entries/:id/notes               margin note                    owner
POST   /entries/:id/read | /unread | /dismiss | /changes-seen          owner
GET    /events/:id                      → event + before_body_html + after_body_html
POST   /entries/:id/snooze              { until }                       owner
POST   /events/:id/revert                                             owner
POST   /capture                         { text, dry_run?, labels? } → Entry, or the parse with tokens
GET    /home?label=                     → { date, feed[], tasks[], upcoming[], agents[] }   owner
PATCH  /settings                        { timezone }                    owner
GET    /days/:date?label=               → { happened[], due[], returning[] }
GET    /calendar?month=2026-12&label=   → { days: { "2026-12-03": { happened, ahead } } }
GET    /search?q=&kind=&label=&author=&deleted=     deleted=true is the trash, owner only
GET    /agents   POST /agents   PATCH /agents/:id   POST /agents/:id/rotate   DELETE /agents/:id   GET /agents/:id/scorecard   owner
GET    /labels   PATCH /labels/:id   POST /labels/:id/merge            owner (GET for both)
GET    /context   GET /context.md   GET /context/items/:id/history     owner and agents
POST   /context/items   PATCH /context/items/:id                      owner
POST   /context/revisions/:id/restore   GET /context/preview?agent=    owner
GET    /observations   POST /observations   DELETE /observations/:id    agents write, all read
POST   /observations/:id/verdict                                      owner
POST   /push/subscriptions   DELETE /push/subscriptions/:id            owner
GET    /push/vapid-key                                                owner
GET    /destinations   POST /destinations   PATCH /destinations/:id   DELETE /destinations/:id   owner
GET    /destinations/:id/deliveries   POST /destinations/:id/check | /test                       owner
GET    /docs/filing.md   GET /docs/api.md                              no token
GET    /oauth/request   POST /oauth/approve                           owner (chat app consent)

Outside /api/v1: POST /mcp (agents), /.well-known/oauth-*, POST /oauth/register, POST /oauth/token. See mcp.md.
```

Errors stay `{ "error": { "code", "message" } }`. 404 for anything that doesn't exist or is deleted.

## What survives from the first slice

| Part | Fate |
|---|---|
| axum server, `spawn_blocking` SQLite, migrations at startup (`src/main.rs`, `src/db.rs`) | Kept |
| Bearer extractor and failure rate limiter (`src/auth.rs`) | Kept; `SpaceDb`/`Role` become `Actor` |
| Key generation and hashing (`src/keys.rs`) | Kept, used for the owner key and agent tokens |
| Markdown and sanitizer (`src/markdown.rs`), CSP and headers (`src/web.rs`, `src/lib.rs`) | Kept |
| Docker, compose, cloudflared, `backup` | Kept |
| `migrations/001_init.sql` | Replaced (no real data; the local seed db is moved to `data/old/`) |
| `space create/list/rekey` | Replaced by `sidenote init` (prints the owner key) and `sidenote owner rekey`; agents are managed in the UI |
| `src/store.rs`, `src/api.rs`, `src/admin.rs` | Rewritten around entries, events and actors |
| Web: key screen, space switcher, Today, item view | Key screen without spaces; Home, Days, Entry, Agents, Search |
| `docs/agents/filing.md`, `docs/agents/api.md`, `scripts/seed.mjs` | Rewritten |

Unchanged decisions: Rust plus an embedded TanStack Router SPA on one origin, installable PWA, Cloudflare Tunnel with no published port, strict CSP with no inline script or style, remote images shown as links, entries kept forever, deleted ones included (soft deletes, restorable; no purge for now), New York for bodies, Skyframe tokens. See the first version of this file in git history for the reasoning.

## Tests

- [ ] **Agent permissions.** Every owner-only route returns 403 to an agent token; a revoked token gets 401.
- [ ] **Upsert by key.** Same agent and key twice gives one entry; two agents with the same key give two; concurrent posts give one.
- [ ] **History.** Every write path appends exactly one event; revert restores the before-state and is itself an event.
- [ ] **Re-raise rule.** A dismissed entry stays dismissed on a same-level update, comes back on a level raise and on `reraise`, and the same for read/unread.
- [ ] **Snooze and push.** A snooze ending re-raises the entry; an urgent one sends one push; running the scheduler twice sends none extra.
- [ ] **Quiet agents.** Missing the interval files one system entry, not one per minute.
- [ ] **Capture grammar.** Task, note, due words in my timezone, labels, `!`.
- [ ] **Sanitizer.** The existing cases stay.

## Build order

1. Schema, `Actor` extractor, entries with history, upsert by key, agent management API. Rewrite the filing doc and seed script.
2. Home, Entry and Agents screens, capture, read and attention, margin notes.
3. Days and calendar, search, labels.
4. Snooze, scheduler, push, quiet agents.
5. ~~`sn` terminal command.~~ Dropped (5 Dec 2026).

## Open questions

1. ~~Snooze preset times (18:00 and 08:00) are guesses.~~ Decided: they're my day hours, a setting in Preferences.
2. Push crate: `web-push` is the obvious one, but it needs checking against our TLS stack and tokio version before we commit.
3. Should agents be able to read margin notes on entries they didn't write? Decided yes (everything is readable), but worth revisiting if notes start to feel watched.

## Future improvements

- Private entries agents can't see.
- Pinned entries on Home.
- An iOS Shortcut for capture.
- Server-side copies of remote images.
