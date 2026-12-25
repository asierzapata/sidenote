# Sidenote: product review (December 2026)

A product manager's pass over the whole app: what Sidenote sets out to be, how far the build gets there, what's missing, and what needs more work. I read the design docs (`docs/design.md`, `context.md`, `observations.md`, `reader-review.md`, `DESIGN.md`, the filing contract) and checked each promise against the code in `src/` and `web/src/`. `docs/reader-review.md` already covers the reader in depth, so this review cites it where the two overlap and doesn't repeat it.

## 1. The philosophy, in one line each

Every recommendation below is tested against these six principles from `design.md`. A feature that breaks one of them is listed under "Don't build".

1. **One kind of entry.** Briefs, alerts, tasks and notes share one model.
2. **Agents are collaborators, history is the safety net.** Agents can edit anything, and every change can be reverted.
3. **Never a way to answer agents.** Agents read shared state on their own schedule. I never reply to them.
4. **Calm.** Only the things that need me stand out. There are no counts, and the one badge is the urgent dot.
5. **Small on my side, big on theirs.** I write one-liners; agents write pages.
6. **Only what we write.** No mirrored calendars or synced mail.

Together with Context and Observations, these make Sidenote a **shared working memory between one person and their agents**. It is also the inbox my agents write to and the notifications that come out of it (decided 26 Dec 2026; see Destinations in `design.md`), without unread counts or anything to clear. It is not a to-do app. The question this review asks is: *does each loop in that memory close?*

## 2. Scorecard

| Loop | What it should do | State | Verdict |
|---|---|---|---|
| **Agents → me** (filing, attention, push) | An agent reaches me at the right volume | Entries, keys, attention levels, re-raise, snooze, urgent push and the Dispatch modal are all built and tested | **Strong** |
| **Me → space** (capture) | I write a thought in under 3 seconds, wherever I am | The web capture line with grammar and chips is built. The iOS Shortcut and a share target are not (the `sn` terminal command was dropped) | **Half-built** |
| **Me → my own things** (editing) | I can change what I wrote | The web app sends exactly one kind of edit, `{ done }`. I can't move a due date, relabel, retitle, flag after capture, or edit or delete a margin note, though the API supports all of these | **Broken** |
| **Agent change → me** (what changed) | I can see and trust what an agent changed | Rebuilt: an in-body diff, a `changes_seen_at` baseline, and Revert with Undo | **Strong** |
| **Me → agents** (Context, Observations) | Agents know what I care about, and I can steer what they believe | Seven sections, staleness, revisions, `/context.md`, observations with verdicts and a 30-day fade | **Strong, but disconnected from Today** |
| **Agents' quality → me** (is each agent earning its place?) | I can tell which agents are useful, noisy or broken | Only last-seen and missed runs | **Missing** |
| **Safety net** (history, delete, backup) | Nothing is lost by accident | History and revert are solid. Deleted entries can only come back through the 5-second Undo toast, and the promised 30-day purge doesn't exist | **Gap** |
| **Time** (Days, due, snooze) | Things come back when they should | Days, the calendar, snooze presets and typed snooze are built. A task's due date never makes it ask for attention | **Gap** |

The foundation is unusually coherent: the attention model, keyed upserts and history are carefully designed and well tested (61 API tests). The gaps sit almost entirely on **my side of the space**: editing, capture away from the web app, and recovery. That makes sense, because the build order put agents first. Now that agents can reach me well, my side is the bottleneck.

## 3. Missing features

Priorities: **P0** is broken or blocks daily use, **P1** is clearly worth doing next, **P2** comes later. Sizes: S ≈ a day, M ≈ 2–4 days, L ≈ a week.

### P0-1. Edit what's mine · M

**Status: built** (5 Dec 2026), except body checklists (reader-review P1-4).

*Principle: "small on my side" means short, not frozen.*

Today a task captured with "fri" can never be moved, a typo in my own title stays forever, and a note I wish were a task stays a note. This is the most common daily friction in the app, and the API already supports all of it (`PATCH /entries/:id`; `PATCH`/`DELETE` on margin notes).

`reader-review.md` P0-2 specifies the editable property strip (Due, Labels, Flag, Kind, Title, Body) and P1-3 covers editing margin notes. Both are still unbuilt. Two additions from this review:

- **Edit from the list, not only the reader.** Tasks live in Today's side column. Rescheduling one should be one action there (a due popover on the task row, or `>` for "push to tomorrow"), not a trip into the reader.
- **Keyed agent entries: content fields are read-only** (decided, option (a) in reader-review). Every owner edit to a keyed agent entry would be silently undone on the agent's next run, so on those entries title, body, labels, due and kind show read-only with a hint ("daily-brief rewrites this on its next run; add a margin note instead"). Flag, Done, snooze, dismiss and margin notes stay available everywhere. Owner-pinned fields (b) wait until there's real usage that needs them.

**Acceptance:** I can reschedule, relabel, retitle, flag and convert my own task from Today and from the reader. Every change appears in History. Keyed agent entries never offer an edit that will be lost.

### P0-2. Due dates that come back · S

**Decided: yes. Status: built** (5 Dec 2026).

*Principle: Calm, but nothing slips.*

A task due today only shows a "late" tint in the side column the day after. It never enters the feed and never asks. Snooze works as a reminder ("asks again at 08:00"), but a due date, which is the more natural way to say "remind me", doesn't. Agents can file tasks with `due_on` that I'll never be told about.

Proposal: on its due day, an open task **surfaces** in the feed at the start of the day (08:00, like the snooze preset) at level `normal`, through the same derived `asking` logic that snooze endings use. It never pushes unless it's urgent. Overdue open tasks stay asking until done, snoozed or rescheduled. This adds no new concept: it's "a due date is a snooze that ends on that day".

**Acceptance:** a task due today appears in today's feed with "Needs you", and dismissing it or snoozing it works as it does for any asking entry.

### P0-3. Capture away from the web app · S–M

**Decided (5 Dec 2026): no terminal command.** Item 1 below is dropped. Items 2 and 3 stay as options.

*Principle: capture in under 3 seconds is "the main way I write".*

Build step 5, the `sn` terminal command, isn't built. Neither is the iOS Shortcut. On the phone, capture means opening the PWA, which is slower than 3 seconds from a cold start (the service worker caches nothing). The server side is already done: `POST /capture` parses the grammar, so every client is a thin wrapper.

1. ~~`sidenote capture "…"` as a subcommand of the existing binary, plus a tiny `sn` shell script for remote use, both reading `SIDENOTE_URL` and an owner key from the environment or `~/.config/sidenote`. **S.**~~ Dropped.
2. An iOS Shortcut that posts dictated or typed text to `/capture`. The work is mostly docs. It needs a capture-only token so the full owner key isn't stored in Shortcuts, which leads to P1-4. **S.**
3. A PWA **share target** (`share_target` in the manifest) so "Share → Sidenote" from Safari captures a link with its title as a note. **S.**

### P1-1. Agent scorecards: is each agent earning its place? · M

**Status: built** (5 Dec 2026). `GET /agents/:id/scorecard`, shown in the Agents inspector. "Opened" is the first time I read an entry (a new `opened_at`, since dismissing also marks read), and each revert records which event it undid.

*Principle: Calm needs a way to keep noisy agents in check, without a channel back.*

The app shows whether an agent *ran*, not whether it's *useful*. Yet everything needed to judge usefulness is already in the data: how often I dismiss an agent's entries without opening them, how often its urgent entries were warranted (opened or acted on within the hour, versus dismissed), how many times it edits a keyed entry, and how often I revert it.

Proposal: in the Agents inspector, a quiet 30-day panel with a sentence for each signal, not a dashboard: "Filed 42 · you opened 31 · dismissed 9 unread · 3 urgent, 1 dismissed within a minute · 2 edits reverted". **Decided: the scorecard is for me only.** Agents don't see it, not in `GET /me` and not in `/context.md`. If an agent is too noisy, I steer it the way I already do: a line in Context's *Working with me*, or changing the agent itself. That keeps the scorecard a judgement I make, not a signal agents optimise for.

This is the single feature that most strengthens my oversight of agents, and it does so without adding any channel back.

### P1-2. Bring Context into Today · S

**Status: built** (5 Dec 2026): Now and the filtered project at the top of Today's side column. The *Working with me* items in the Agents inspector are not built.

*Principle: staleness is only calm if I actually see it.*

Context is the deepest feature in the app, yet it lives on its own tab. The "Later" list in `context.md` already names the fix. Two items are cheap and high value:

- **Now in Today's side column**, above tasks: my two or three Now items, with "Stale" in amber when they're over a week old. This is what keeps Context true week to week, which every agent depends on.
- **A project's context at the top of Today when it's filtered by that project's label.** The label link already exists.

Showing an agent's *Working with me* items in its Agents inspector is a smaller third.

### P1-3. A recoverable safety net · S

**Status: Trash built** (5 Dec 2026), as a Deleted scope in Search. Scheduled backups are not built.

*Principle: "history is the safety net" should cover delete too.*

- **Trash.** Deleted entries can come back only through the 5-second Undo toast, though `POST /entries/:id/restore` exists. Add a "Deleted" scope to Search/Archive (`All | Needs you | Open tasks | Deleted`) with Restore on each row.
- **Keep deleted entries forever** (decided, for now). Nothing purges them, and `design.md` now says so. The Trash view is what makes that useful: a deleted entry is out of the way, never gone. Revisit if the database grows enough to matter.
- **Backups.** `sidenote backup` exists but has to be run by hand. A daily snapshot from the scheduler with a retention of 7 copies, plus a "last backup" line in Preferences, matches the "nothing is lost" stance.

### P1-4. Scoped tokens · M

*Principle: the token is the identity, so identities should be no more powerful than they need to be.*

There are two kinds of key: the all-powerful owner key, and agent tokens that can edit everything. Two real needs fall between them:

- A **capture-only owner token** for the iOS Shortcut and other devices (P0-3), so a lost phone shortcut can't delete entries or revoke agents.
- A **read-only agent token** for agents that only consume Context and entries (a calendar planner, for example). "Agents can edit anything" is the right default, but not the only safe one.

Add a `scope` to agent tokens (`write` by default, `read`) and an owner-side "device keys" list (capture only), each revocable from the UI.

### P1-5. Describe what each agent does · S

*Principle: one place where I can see who works for me.*

`design.md` says the Agents list shows "what it does and when it runs". The schema has no description: the list shows the name, the cadence and last seen. Add `description` (one line, which I write, with the agent allowed to fill it on first run) and show it in the list, the palette's agent preview and the urgent modal ("prod-monitor · watches checkout latency"). When a push wakes me up, I should know what sent it.

### P2-1. Moving through entries · M

From `reader-review.md` P1-5 and still unbuilt: `j`/`k` next and previous in the reader within the list I came from, `d`/`e`/`f` keys, and a kept reading position. Home already has `j/k/d/s`. Bringing the same keys to the reader turns morning triage into one loop.

### P2-2. Entries that link to each other · M

From `reader-review.md` P2-6: `[[#42]]` links and a "Mentioned in" list. This matters more once agents keep incidents in keyed entries and file follow-ups. The filing doc should then say "link the entry you build on".

### P2-3. Live updates over server-sent events · M

**Status: built** on `main` (`GET /api/v1/live`).

Already in "Future improvements". Today the app refetches on focus. With an urgent modal that has to "open in any open tab", that works only because the scheduler pushes. A desk-side tab that never loses focus won't see a normal "Needs you" until I click it. SSE on one endpoint (`/events/stream`, broadcasting entry ids that changed) also covers "changes while you read" (reader-review §2.4), which is still open.

### P2-4. An offline shell for the PWA · S

The service worker only handles push. Opening the installed app on a weak connection shows a blank screen. Cache the app shell and the last `/home` response so the app opens instantly and shows "offline · showing 08:42". It also makes phone capture feel native: queue captures while offline and send them later.

### P2-5. A weekly look back · S

**Removed (26 Dec 2026).** It was built as an optional Sunday entry and taken out again: a summary like that is an agent's job.

The Days view shows what happened, one day at a time. A Sunday "week in Sidenote" entry, authored by Sidenote, would cover tasks done, entries filed by agent, stale Context items and new observations. It would be the natural weekly prompt to review Context, which `context.md` lists as a maybe. Ship it only if staleness in Today's side column (P1-2) isn't enough.

## 4. Features that need more work

| Area | Today | What to change |
|---|---|---|
| **Snooze presets** | 18:00 and 08:00 are hard-coded guesses (design open question 1) | Make "evening" and "morning" settings in Preferences, used by snooze, due surfacing (P0-2) and the weekly digest. **Built** (day hours in Preferences; snooze and due dates use them) |
| **Observations count** | "N new observations" appears only on the Context page | Fine for Calm. Add it to Context's masthead tab as plain text (no dot), so new observations aren't invisible until I happen to visit |
| **Quiet agents** | A system entry when an interval is missed. It stops asking when the agent comes back, but still reads "prod-monitor hasn't run in 3h" | When the agent comes back, add "Back at 09:14" to the entry, so the feed doesn't show a stale alarm |
| **Labels** | Rename and merge work. "Entry history doesn't record either" | Fine as is, but labels with zero entries pile up. Show counts and offer "Remove unused" |
| **Search** | Full text, with kind, author and label filters | Add a date range, and "unread" as a scope. Days covers navigation by date, but finding "the brief from around mid-November" is clumsy |
| **Capture grammar** | Due *dates* only | Add a time ("fri 9am") that sets a snooze, since a reminder at a time is what people mean. Typed snooze already parses this, so reuse it |
| **Margin notes** | Times only (`HH:MM`); no edit, delete or quote | reader-review P1-3. The full timestamp is a 10-minute fix and should ship on its own now |

## 5. Don't build

Requests that will come up and that break a principle:

- **Replies, "approve" buttons or choices for agents** (principle 3). Agent scorecards (P1-1) and Observation verdicts give the same steering without turning Sidenote into chat.
- **Unread counts, per-label counts or a badge for normal attention** (principle 4). Keep the single red dot.
- **Calendar or mail sync** (principle 6). An agent can read the calendar and write "Your 14:00 moved" when it matters.
- **Rich text editing, nested pages or databases** (principle 5). The markdown textarea in P0-2 is enough.
- **Recurring tasks, as a scheduler feature.** It's tempting, but "every Monday" is exactly what an agent can do: post a keyed task each week. Document it as a pattern in the filing doc instead of building it.

## 6. Suggested order

1. **P0-1 Edit what's mine** and **P0-2 Due dates that come back**. My side of the space is the bottleneck.
2. **P0-3 Capture away from the app**: the share target and the iOS Shortcut, if phone capture feels slow (no terminal command).
3. **P1-2 Context in Today** and **P1-3 the safety net**, both small, and they make two existing promises true.
4. **P1-1 Agent scorecards**, the biggest new idea and the strongest fit with the philosophy.
5. **P1-4 Scoped tokens** before the iOS Shortcut ships; **P1-5 agent descriptions** alongside.
6. The P2 items, and the "needs more work" fixes as small follow-ups.

## 7. Decisions (5 Dec 2026)

1. **Due dates surface tasks.** On its due day an open task starts asking at 08:00 at level `normal`, and stays asking while overdue until done, snoozed, dismissed or rescheduled (P0-2).
2. **Agents don't see their scorecard.** It's for me only (P1-1).
3. **Owner edits on keyed agent entries: read-only content fields first** (option (a)). Owner-pinned fields later, if real use asks for them (P0-1).
4. **Deleted entries are kept forever, for now.** No purge; a Trash view to restore them (P1-3).
5. **No terminal command for capture.** `sn` is dropped (P0-3).
