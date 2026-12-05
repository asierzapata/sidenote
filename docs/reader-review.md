# The reader: feature review and proposals

The reader is the entry screen (`web/src/routes/entries.$id.tsx`): the Dossier layout with the property strip, the reading canvas and the `Outline | Margin | History` sidecar (on phones, `Brief | Margin | History`). This review lists what it does today, what is missing, and one thing that is broken, then proposes features in priority order.

Method: I read the reader, `Prose`, the markdown renderer and the API, then ran a seeded verify stack and drove one scenario on desktop (1440px) and phone (390px). In the scenario an agent files a long incident report with headings, a table, code, a callout, a task list and a footnote. I read it and add a margin note. The agent then edits a number in the summary, adds a list item, ticks a checkbox and adds a label.

## 1. What the reader does today

| Area | What works |
|---|---|
| Reading | Sanitized markdown: GitHub tables (full width, scroll when wide), task lists, footnotes that scroll in the page, callouts, code blocks. Remote images show as links. |
| Reading view | `Aa` popover: width (Normal / Wide), size (Compact / Default / Large), typeface (Serif / Sans). Saved in `localStorage`. |
| Navigation in the page | Automatic outline when the entry has 2+ headings (h1–h3). The active heading is tracked. The `Contents` sheet on phones. |
| Properties | From, Status (Done / Needs you / Urgent / Snoozed / Dismissed, or the kind), Due, Updated, up to 5 labels that link to Search, `#id · key`. |
| Actions | Done / Reopen (tasks; also the title checkbox), Snooze (presets and a picker), Dismiss, Mark unread, Delete with an Undo toast. |
| Margin | Read the notes, add a note (Enter saves), an "agents read, never reply" hint, an animated arrival. |
| History | Every event with its actor and time, Revert on each revertable event. |
| Agent edits | Opening an entry marks it read. If an agent edited it since your last read, a strip says "N agent edits since you read it" with "Inspect diff". |
| Keyboard | `Esc`/`u` back, `n` note, `h` history, `o` outline, `s` snooze. |

The foundation is good: reading quality, the reading-view controls and the outline are strong. The gaps sit in three places: **understanding what changed**, **acting on the entry**, and **moving between entries**.

## 2. What doesn't work: "What changed"

This is the reader's most important job after reading. Agents keep editing keyed entries as incidents evolve, and the design promises "Show changes opens the history with each edit's before and after". In practice:

1. **The diff is unreadable.** `EventDiff` prints the whole old body struck through, then the whole new body, as two flat blocks. Line breaks are collapsed, so the markdown becomes one paragraph of `## Summary | Metric | Before |…`. In the test, the agent's changes ("305ms", a new list item "4. Feature-flag the new lookup off", a ticked checkbox) cannot be found in about 60 lines of red and green text.
2. **Diffs only cover title and body.** A labels-only edit highlights the history row and shows nothing. Due date, kind and attention changes never show a before and after, and the history row only says "changed the labels", not which ones.
3. **The diff is gone after one look.** Opening the entry marks it read. The "since you read it" baseline lives only in the open component (`useState(before)`), so a reload, or going back and returning, removes the strip, and an earlier edit's diff can no longer be opened anywhere. (I reproduced this by accident: the first test run opened the entry and the strip never came back.)
4. **Changes while you read are silent.** If the entry refetches while it is open (window focus), the new text replaces the old in place, with no strip, because the baseline was captured at mount.
5. **Revert is blind.** On desktop, Revert appears only on hover and shows nothing of what it will put back. The "Reverted" toast has no Undo, unlike every other action.

## 3. Gaps

| # | Gap | Who feels it | Evidence |
|---|---|---|---|
| G1 | What changed is broken (section 2) | Every keyed agent entry | Screenshots in the test run |
| G2 | **I can't change an entry.** The only write the web app sends is `done`. No reschedule (due), no relabel, no fixing a typo in my own title, no turning a note into a task, no flag or unflag ("needs you") after capture. | My own tasks most of all: a task captured as due "fri" can never be moved | `grep "kind: 'patch'"` finds only `{ done }` |
| G3 | Margin notes can't be edited or deleted, though the API supports both (`PATCH` with body only, `DELETE`) | Me | `src/entries.rs` `patch()` |
| G4 | Margin notes show only `HH:MM`, so a note from last week reads like one from today | Me | `time(n.created_at)` |
| G5 | Margin notes aren't tied to a passage. On a long report, "Prefer option 2" only makes sense if you remember there's a list of options. Agents read these notes without that context too. | Me and agents | — |
| G6 | Task-list checkboxes in a body can't be ticked. Agents write "Next steps - [ ] …" and I have no way to mark one off. | Me | Rendered as disabled inputs |
| G7 | No moving between entries. Home and Search have `j/k`, but in the reader there is no next or previous, so triaging the morning means Back, down, Enter, repeatedly. | Me, daily | `useKeys` in the reader |
| G8 | Long reports always open at the top, and returning loses your place | Me | `scrollTo({top: 0})` on open |
| G9 | Links to other entries open a new tab. Agents can't usefully cite an earlier report, and there are no backlinks. | Me and agents | Every link is `target=_blank` |
| G10 | No copy affordances: code blocks, a link to a heading, the entry as markdown | Me | — |
| G11 | Small rough edges: the phone switcher says "Brief" for tasks and notes; Status falls back to the kind ("report"); the reader has no `d`/`e`/`?` keys | Me | Screenshots |

## 4. Proposed features

Priorities: **P0** fixes something broken or blocking, **P1** is clearly worth it next, **P2** is later. Sizes: S ≈ a day, M ≈ 2–4 days, L ≈ a week.

### P0-1. "What changed", rebuilt (fixes G1) · L

**Status: built.** Everything below except collapsing long removed blocks and diffing changes that arrive while the entry is open without a refetch (an agent's edit now arrives over the live stream and refetches the entry, which shows the "changed" strip; diffing it against what was on screen is still to do). Keyed agent entries follow option (a) in P0-2.

**Goal:** within 5 seconds of opening an edited entry, I know what the agent changed, I can see it where it happened, and I can undo it safely.

**In the reader canvas.** The strip stays where it is and gets specific:
`researcher changed the body, labels · 2 edits since you read it · 11:24` with `Show changes` and `Got it`.

`Show changes` turns on a **changes view in the body itself** (the "later improvement" design.md already names):
- Diff the markdown **by block** (paragraph, list item, table row, code block, heading), then **by word** inside a changed block. Use `jsdiff` (`diffArrays` on blocks, `diffWords` inside them), in the client.
- Changed blocks get a 2px marker in the left gutter of the reading measure: positive for added, amber for changed. Inserted words get a positive tint; deleted words show inline, struck through in `--color-danger`. A removed block shows as one struck line, collapsed when it's long ("removed 6 lines · show").
- A small navigator sits at the top of the measure: `Change 1 of 3  ↑ ↓`, with keys `[` and `]`. It scrolls to each change.
- Table rows diff by cell, so `1,020ms → 1,180ms` shows as one changed cell, not a changed table.
- Title changes show the same word diff on the title.

**Non-body fields** show as one readable line in the strip and in History: `Labels +incident +payments`, `Due Fri 4 → Mon 7`, `Kind note → task`, `Attention none → urgent`.

**In History.** Every event can be expanded, at any time, not only the "new" ones. A body event shows a summary ("2 paragraphs changed, 1 list item added") and `Show in body`, which turns on the changes view against that event's before. The history row says what changed: "changed the labels (+incident)".

**Keep the baseline (fixes the disappearing diff).** Reading and "seen the changes" become two different things:
- `read_at` keeps its meaning: it clears the unread dot and `edited_since_read` in the feed.
- A new owner-only `changes_seen_at` on the entry, set by `POST /entries/:id/changes-seen` (`Got it`, or opening the changes view and leaving). It is not an event, like read.
- `GET /entries/:id` adds `unseen_changes: { since, events: [event ids] }`: agent edit events after `changes_seen_at`. The strip renders from this, so it survives reloads and coming back, and it ends only when I say so.

**Live changes.** When the open entry's `updated_at` moves while I'm reading, don't swap the text silently. The strip appears ("researcher just updated this"), and `Show changes` diffs against the version I was reading.

**Safer revert.** Revert lives inside the expanded event (always visible, not hover-only) and says what it restores ("Put back: Labels −incident"). The toast gets Undo, which reverts the revert.

**Acceptance**
- The test scenario's three body changes and the label change can each be found in under 5 seconds, on desktop and phone.
- Reloading or coming back keeps the strip until `Got it`.
- An edit that arrives while the entry is open shows the strip.
- Revert shows what it restores, and the Undo restores the edit.

**Not in scope:** diffing across non-adjacent versions ("compare any two") and agent-to-agent attribution per line.

### P0-2. Edit what's mine in the reader (fixes G2) · M

**Status: built**, with option (a). Due, labels, kind and the title and text (one edit mode, `e`) are editable on entries that aren't keyed; Flag (`f`) everywhere. Today's task list reschedules with a due popover on each row. Labels are a picker with create, not a free combobox.

The principle "small on my side" means I don't write long bodies. It doesn't mean I can't move a due date. The property strip becomes the editor:

| Property | Control | Notes |
|---|---|---|
| Due | Popover with the snooze-style presets (Today, Tomorrow, Next Monday) and a calendar, plus a "Clear" | Reuses the capture grammar for a typed `fri` |
| Labels | Combobox over `GET /labels`, create on Enter | The same token look as today |
| Status → **Flag** | Toggle "Needs you" (`owner_attention: normal`) / off | My flag, separate from the agent's, as the model already intends |
| Kind | Menu: Note ⇄ Task (and Report for agent entries) | Changing away from task drops done, as the API does |
| Title | Click to edit inline, Enter saves, Esc cancels | |
| Body | `e` or Menu → "Edit text": a plain markdown textarea in the measure, `⌘Enter` saves | My own entries only in v1 (see the constraint) |

Every save is a normal `PATCH`, so it is in History with Revert for free.

**Constraint to settle first (open question 1).** A keyed agent post **replaces** `title`, `body`, `labels`, `due_on` and `kind`. If I relabel the brief or move its due date, the agent's next run silently undoes it. Options:
- (a) v1: allow the owner-safe fields everywhere (Flag, Done, margin notes), and allow content fields (title, body, labels, due, kind) only on entries that aren't keyed or that I wrote. On keyed agent entries, show them read-only with a hint: "daily-brief rewrites this on its next run; add a margin note instead".
- (b) Later: owner-pinned fields. An owner edit on a keyed entry pins that field, and keyed posts skip pinned fields. This needs a schema change and a line in the filing doc.

I recommend shipping (a) and revisiting (b) once there's real usage.

**Acceptance:** I can reschedule, relabel, flag, convert and retitle one of my tasks from the reader without leaving it, each change shows in History, and keyed agent entries never offer an edit that will be lost.

### P1-3. Margin notes that point at something (fixes G3, G4, G5) · M

**Status: partly built.** Edit and delete (with Undo) and full timestamps are in. Quoting a passage is not.

- **Edit and delete** a note: a `…` on hover or long-press, inline editing with the same textarea. Delete uses an Undo toast. The API already exists.
- **Full timestamps** with `when()` ("Tue 11:22", "3 Dec, 11:22").
- **Quote a passage.** Select text in the body and a small `Note` button appears by the selection (`n` while text is selected does the same). The composer opens with the quote. The note is stored as markdown, a `> quoted text` line followed by my note, so there's no schema change and agents get the context in plain markdown.
  - The reader highlights each quoted passage it can find in the body with a faint underline and a margin dot. Clicking the dot or the note's quote scrolls to the passage and flashes it.
  - If an agent later edits the passage away, the note keeps its quote and shows "passage changed". Nothing breaks.
- On phones the selection button opens the Margin tab with the composer prefilled.

**Acceptance:** I can quote a row of the options list, the note shows it, the passage is marked in the body, and editing or deleting a note works with Undo.

### P1-4. Tick checklists in the body (fixes G6) · S

Task-list items become real ui-sdk checkboxes. Ticking toggles the n-th `[ ]`/`[x]` in the markdown and `PATCH`es the body, which is recorded and revertable like any edit. It follows the same rule as P0-2: enabled on my entries and unkeyed entries; on keyed agent entries the boxes stay read-only, with the same hint. (Or enable them once owner-pinned fields exist.)

### P1-5. Move through entries, and keep my place (fixes G7, G8, G11 keys) · M

- **Next and previous in the list I came from.** Home, Search, Days and the palette pass their ordered ids in router state. The reader shows `↑ ↓` in the bar ("3 of 9 in Today") and takes `j`/`k`. Each one opens the next entry, which marks it read, as opening does today.
- **Act from the keyboard:** `d` done/reopen, `e` edit, `f` flag, `l` labels, `[`/`]` changes, `?` a key cheatsheet popover.
- **Keep the reading position** per entry in `sessionStorage` (the heading in view plus an offset), and restore it when I come back to an entry in the same session. Show a 2px progress line under the bar for entries longer than two screens.

**Acceptance:** I can triage all of this morning's agent entries with `j`, `d`, `s` and `n` without going back to Home.

### P2-6. Entries that link to each other (fixes G9) · M

- Render links to this Sidenote's own entries (`/entries/42`, or a short form `[[#42]]` that agents can write) as in-app links in the same tab, with the target's title on hover.
- Add a **"Mentioned in"** section at the bottom of History (or a fourth sidecar tab if it grows) listing entries that link here. That turns a chain of incident updates into something you can follow.
- Add one line to `filing.md`: "link earlier entries you build on with `[[#id]]`".

### P2-7. Copy and share affordances (fixes G10) · S

- A copy button on code blocks (on hover on desktop, always on touch).
- A copy-link anchor on headings (`#sec-…`); the outline already has stable ids.
- Menu items "Copy link" and "Copy as markdown", for pasting a report into a PR or a chat.

### P2-8. Polish (fixes G11) · S

Status: partly built (the kind-named phone tab and the `Kind` cell; the outline tracking isn't).

- The phone switcher's first tab is named after what it is: "Report", "Task" or "Note", or a neutral "Text". Not "Brief".
- When an entry has no state, Status says "—" and the kind moves to its own `Kind` cell (which becomes the P0-2 control).
- The outline's active heading tracks the last heading above the fold, not the first one inside a thin band, so it doesn't stick on long sections.

## 5. Suggested order

1. **P0-1 What changed** (the broken feature, and the biggest daily cost). Ship the in-body changes view and the `changes_seen_at` baseline first; the History upgrades and revert preview follow in the same milestone.
2. **P0-2 Edit what's mine**, with option (a) for keyed entries.
3. **P1-5 Next/previous and keys** (cheap, and it changes the daily triage loop).
4. **P1-3 Margin notes**, then **P1-4 Checklists**.
5. **P2** items as small follow-ups.

Each one updates `DESIGN.md` where it sets a new rule (the changes view and the editable property strip), and `docs/design.md`'s Entry section and data model for `changes_seen_at`.

## 6. Open questions

1. ~~**Owner edits on keyed entries:** read-only content fields (a) or owner-pinned fields (b)?~~ **Decided (5 Dec 2026): (a) first.** Content fields and body checklists are read-only on keyed agent entries; pinned fields wait for real use.
2. **Should quoted margin notes be easy for agents to parse** (a fixed `> ` prefix is enough), or do we want a structured `anchor` field in the API?
3. **Is `Got it` one action too many?** The alternative is that leaving an entry after opening the changes view counts as seen, with no button. I'd start with the button and drop it if it feels like a chore.
4. **Next/previous across days:** should `j` past the end of Today continue into yesterday, or stop?
