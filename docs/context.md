# Context: what I'm thinking, for my agents

Sidenote today tells my agents what *happened* (entries, history, days) and what I *have to do* (tasks). It tells them almost nothing about what I'm *trying to do* and how I weigh things. The daily brief gets that from a separate Notion page, "My priorities", which has five headings: current goals, active projects and my role, people whose requests come first, what to ignore, and notes for the brief. It works, but it lives outside Sidenote, it has no history, nothing shows when it goes stale, and only the brief reads it.

**Context** is a page in Sidenote where I keep what I'm thinking: my focus, goals, projects, people, worries, opportunities and the direction I want things to go. Every agent reads it on every run, and uses it to decide what matters, what to leave out and how to write to me.

## 1. What an agent needs to tailor its work to me

Starting from the questions an agent asks itself while it works, and grouped by how fast the answer changes:

| An agent wonders | Example answer | Changes |
|---|---|---|
| What is this week about? Is anything unusual right now? | "Projections demo on Thursday", "Off Friday", "Interviewing two candidates" | Weekly |
| What am I trying to achieve this quarter, and by when? | "Ship Projections before paternity leave in February" | Monthly |
| Which projects am I in, in what role, and how are they going? | "Platform Initiative, tech lead, at risk" | Every week or two |
| Whose requests come first? Who matters, and how? | "Albert and Thais first", "Diana, my report: watch her load" | Monthly |
| What am I worried about? | "Fabric's runtime migration will stall when I'm out" | When it changes |
| What opportunities do I see? | "The components move could take AI features out of the monolith" | When it changes |
| What's still open in my head? | "Do we keep two renderers through Q1?" | When it changes |
| How do I want things to move? What did I decide, and what do I believe? | "New UI goes into components, never the legacy views", "No new endpoints in the monolith" | Rarely |
| How should agents work with me? What should they skip? | "Skip coffee breaks", "Put design sessions and talks I give first", "Write in English" | Rarely |

Three things follow from this list.

1. **The answers differ in how long they stay true.** "This week" goes stale in days, "how I want the codebase to move" in quarters. A single free-form page can't tell an agent which lines are still true, and it can't tell me which lines need a look.
2. **Some answers are about the work, some about me.** Goals, projects and worries describe the work. "Skip coffee breaks" describes how to work with me, and it's the only group an agent should follow as an instruction.
3. **Projects already exist in Sidenote as labels.** An agent filing to `#projections` should be able to find what I think about Projections.

## 2. How other tools solve it

| Tool | How it collects context | What to take | What to leave |
|---|---|---|---|
| ChatGPT custom instructions ([docs](https://learn.chatgpt.com/docs/personalize)) | Two free-text boxes, "what should ChatGPT know about you" and "how should it respond", 1,500 characters each; project instructions override them | Keep *about me* apart from *how to respond to me*; a narrower scope overrides a wider one | One undifferentiated box, no history, no staleness |
| Claude Projects and memory | Project instructions plus uploaded documents, explicit rather than auto-extracted | Context the person writes and can see is easier to trust than inferred memory | Context per project only, so there's no one place for *me* |
| OpenClaw (Clawdbot) workspace ([docs](https://docs.openclaw.ai/concepts/agent-workspace)) | Separate files loaded every run: `USER.md` (the human: preferences, relationships, active projects), `SOUL.md`/`IDENTITY.md` (the agent's persona), `MEMORY.md` (curated long-term memory), `HEARTBEAT.md` (a short checklist for scheduled runs) | Split by purpose, and keep the part about the human apart from the agent's persona. A size budget keeps it read-every-run cheap | Persona files: I don't give my agents roles, so a persona per agent is overhead. A small per-agent note is enough |
| Granola agent brief ([announcement](https://www.granola.ai/blog/introducing-your-agent-brief)) | Inferred from meetings: priorities, projects, people, communication style, shared with connected AI tools | The same four groups show up again, and one document is shared with every tool | Inferred content I can't edit line by line; I want to write it myself |
| Linear project updates ([docs](https://linear.app/docs/initiative-and-project-updates)) | Health (On track / At risk / Off track) plus a short write-up; the health icon turns grey when an update is missed | One-word health per project, and staleness shown on the item itself rather than as a notification | Team ceremony; this is one person's notes |
| "How to work with me" manuals ([Atlassian](https://www.atlassian.com/team-playbook/plays/my-user-manual)) | Prompts: how I communicate, how I like feedback, my hours, my pet peeves | Their prompts are a good checklist for the "Working with me" section | Written once and forgotten. The value here is in keeping it current |

The patterns that recur: **separate groups instead of one box**, **"about me" kept apart from "how to treat me"**, **context the person writes and can correct**, **narrower scopes that override wider ones**, and **staleness shown on the item**.

## 3. The design

### Seven sections

The Notion page's five headings become seven, ordered from what changes fastest to what changes slowest:

| Section | What goes in it | Extra field | Goes stale after |
|---|---|---|---|
| **Now** | This week's focus and anything unusual: a launch, time off, a crunch | *Until* (a date; after it the item lapses and agents stop seeing it) | 7 days |
| **Goals** | Outcomes I'm working towards | *Target* date | 30 days |
| **Projects** | What I'm in, my role, how it's going | *Health*: on track, at risk, off track, paused; and a *label* | 14 days |
| **People** | Who matters and how to weigh their requests | | 90 days |
| **Radar** | What I'm worried about, opportunities I see, questions still open | *Kind*: worry, opportunity, question | 30 days |
| **Direction** | How I want things to move: principles, decisions, bets (the codebase, the team, the product) | *Kind*: principle, decision, bet | 90 days |
| **Working with me** | How agents should work with me: what to skip, what to put first, tone, language | *Agent* (optional: applies to one agent only) | 90 days |

Each item is a short title, which is the point, and an optional markdown body for the reasoning. Titles stay short on purpose: this is the page I keep current, so it has to be quick to update.

### Behaviour

- **Mine to write, theirs to read.** Only the owner writes Context, like margin notes. Agents read it on every run. Everything except *Working with me* is background for judgement. *Working with me* is how I want them to work, so they follow it.
- **Staleness, not notifications.** Each item remembers when I last edited or confirmed it ("Still true"). After its section's window it shows as *stale* in the list. No badges and no entries in the feed, in line with "Calm".
- **History.** Every change keeps a revision, so I can see how my thinking changed and restore an older version. Agents can tell what changed from each item's `updated_at`.
- **Archive, don't delete.** A finished goal or a solved worry is archived. It leaves what agents read but stays in its history.
- **Projects link to labels.** A project carries a label. In the agent-facing text the project shows its `#label`, so an agent filing to that label knows the project's context.
- **One text for agents.** `GET /context.md` renders everything current as one markdown document for an agent's prompt: lapsed and archived items are left out, and *Working with me* items for other agents are left out too. The page has an "As agents read it" view that shows exactly this text, for any agent.

### Where it lives

A **Context** section in the masthead (Today · Days · Context · Agents) and in the phone tab bar. The page uses the Roster layout like Agents: sections down a hairline list on the left, with a monospace gutter for health or staleness, and an inspector on the right for editing in place. On phones, the inspector opens in a bottom drawer.

### API

```
GET   /context                       → { items, updated_at }             owner and agents
GET   /context.md                    → markdown for the calling agent    owner and agents
GET   /context/preview?agent=        → { markdown, html }                owner
POST  /context/items                 create                              owner
PATCH /context/items/:id             edit, reorder, archive, mark still true   owner
GET   /context/items/:id/history     → revisions                         owner and agents
POST  /context/revisions/:id/restore                                     owner
```

## 4. Observations

What agents notice about my work, written by them, kept beside my own lines, and steered by my verdicts. See [observations.md](observations.md).

## 5. Later

- Show *Now* on Today's side column, so I see it every morning and keep it current.
- Show a project's context at the top of Today when it's filtered by that project's label.
- Show an agent's *Working with me* items in its Agents inspector.
- A weekly "review your context" nudge from Sidenote, if staleness in the list isn't enough.
- Let the brief open with what changed in Context since yesterday.
- Migrate the Notion "My priorities" page and point the brief at `GET /context.md`.

