# Mobbin research brief: Sidenote

You have the Mobbin MCP. Use it to find how real apps solve the UX problems below, then write up what you found in the exact format at the end. **Don't design or write code.** Another agent will take your findings and redesign the screens. Your output is its only input, so every claim needs a Mobbin link the other agent can open.

## The product

Sidenote is a personal web app (installed as a PWA on iPhone, and used in Safari on a Mac). One person shares it with several AI agents of their own. The agents write into it, and so does the person:

- **Agents** post entries on their own schedule: a long daily brief every morning ("what to prepare, which meetings, how"), a production monitor that watches deploys and raises an alert when something breaks, CI results, inbox triage. They can also edit entries and complete tasks.
- **The person** writes small things: a one-line task, a quick thought, a short note in the margin of an agent's entry. It's not a notes or documents app.
- **It is never a chat.** The person never replies to an agent from here: no reply box, no "pick an option", no buttons that send commands. Agents just read the shared state on their next run. Leave out any reference that depends on replying.
- **Calm is the main value.** Things that need the person stand out. Everything else waits quietly. No unread counts, no badges, nothing to "clear to zero".

The core concepts the UI has to express:

| Concept | What it means in the UI |
|---|---|
| Entry | One kind of item for everything: a note, a task (can be done), or a report. Has an author (you, a named agent with a colour, or the system) and optional labels and due date. |
| Attention | An entry can ask for attention, `normal` or `urgent`. It stays at the top of Home until dismissed, snoozed, or (for a task) completed. Urgent ones also send a push notification. |
| Snooze | Hide an entry until a chosen time (in 1 hour, this evening, tomorrow morning, next Monday, or a custom time), then bring it back to the top. |
| Read | Opening an agent's entry marks it read. Unread is a quiet dot, never a count. If an agent edits an entry after it's been read, it shows "edited since you read". |
| Margin note | A short note the person attaches beside an entry. Only the person writes these. |
| History | Every change records who made it. Any change can be reverted in one click. |
| Day | How the person moves through time. Past days show what happened (a timeline of changes by them and their agents). Future days show what's due and what comes back from snooze. Today is Home. |
| Agents | Each agent has a name, colour and "last seen". If an agent misses its expected run, the person gets a gentle warning. |
| Capture | One always-visible line on Home for writing things down fast, with inline shortcuts: `[] ` makes a task, `#label`, `!` asks for attention, a trailing `fri` or `tomorrow` sets a due date. |

The current screens are Home (capture line, "Needs you" attention cards, today's tasks, today's entries as a timeline), Days (a month grid plus the selected day's timeline or due list), Entry (body in a serif, margin notes beside it, history at the bottom), and Agents. Inspirations the person named: the Devin app's feed (one feed with many agents underneath, where things that need you come with inline actions such as snooze), and glamp (a calendar and an activity timeline of what the person and their agents did).

## What to research

Run these searches. Use `search_screens` unless the line says flows. Search both `ios` and `web` where it says both. Follow the Mobbin search rules: one target per query, at most three constraints, and plain phrases. Pull more (with exclusions) when the first pull is thin.

1. **Attention / "needs you" feed with inline actions.** Items that need the user sit at the top of a home screen, each with actions like snooze, dismiss or done on the item itself. Queries such as "home feed with items that need attention", "notification inbox with snooze", "task card with snooze and done actions". Both platforms.
2. **Snooze picker.** How apps offer preset times and a custom time (mail apps, reminders, task managers). "snooze time picker", "remind me later options". iOS and web.
3. **Calm unread state.** Unread shown without counts: dots, weight changes, "new since last visit" dividers. "feed with unread dots", "new since last visit divider". Both.
4. **Quick capture with inline syntax.** A single input that parses dates, tags or priority as you type, and shows that it understood (chips, highlighting). "quick add task with natural language date", "quick capture input". Both. Also check `search_flows` for "adding a task with natural language".
5. **Day timeline / activity log with several actors.** A per-day list of who did what, with avatars or colours per actor, and revert or undo on individual changes. "activity log", "audit log with revert", "version history", "team activity feed". Mostly web.
6. **Calendar month grid used for navigation, with past activity and future due items.** A compact month picker with dots or markers, next to a day detail list. "calendar with day detail list", "month view with event dots". Both.
7. **Home that mixes several sources by time.** Today's view combining tasks, notes and incoming reports from different senders, without becoming an email inbox. "today view", "daily overview home". Both.
8. **Reading a long entry with margin notes and history.** An article or document reader with side notes or annotations, and a version history panel. "document with comments in the margin", "reader view with highlights and notes", "version history panel". Both.
9. **Bots or integrations shown as identities.** A list of connected agents or bots, each with a name, colour or avatar, last active time and a warning state. "connected integrations list with status", "bot list with last active". Web.
10. **Mobile Home for the PWA.** How the attention cards, tasks and timeline fit on a 390pt-wide phone screen, and where the capture input goes (top, bottom bar, floating button). "today screen with quick add bar", "home with bottom capture input". iOS.

If a search brings up the Devin app, Things, Todoist, Linear, Superhuman, Spark, Reflect, Amie, Notion Calendar, Sunsama, Craft, GitHub or Vercel, look at those first, but don't stop there.

## How to judge a reference

Keep a reference only if it helps solve one of the problems above **within Sidenote's rules** (calm, no replying to agents, small inputs from the person, long writing from agents). For each one you keep, note which rule it fits or would break. A beautiful inbox that's built around unread counts is a counter-example worth one line, not a model.

## Output format

Return one markdown document with exactly these sections. Every reference uses the app name, platform, and its `mobbin_url`. Never describe a screen you didn't open.

```markdown
# Sidenote Mobbin research

## 1. <Problem name, from the list above>

### Patterns found
| Pattern | Apps (platform, mobbin_url) | How it works, in one or two sentences | Fits Sidenote? (yes / partly / no + why) |
|---|---|---|---|

### Best reference
<One app and screen, its mobbin_url, and specifically what to take from it: layout, hierarchy, interaction, copy, motion. Be concrete: "snooze opens a sheet with 4 presets as rows, each showing the resolved time on the right", not "nice snooze UX".>

### Counter-examples
<What to avoid, with a link, in one line each.>

### Recommendation for Sidenote
<2 to 5 bullets the redesign agent can apply directly to Home, Days, Entry or Agents. Name the screen and the element.>

(repeat for 2 to 10)

## Cross-cutting findings
<Patterns that showed up across several problems: density, how author identity is shown, how actions appear (always visible vs on hover vs swipe), empty states, light and dark. With links.>

## Top 10 changes, ranked
| # | Change | Screen | Evidence (mobbin_urls) | Effort (S/M/L) |
|---|---|---|---|---|

## Searches run
<Every query, tool, platform and mode, with how many useful results each gave, so gaps can be re-searched.>

## Gaps
<Problems where Mobbin had nothing good, and what you'd try next.>
```

Keep the prose short and specific. Links and concrete observations matter more than adjectives.
