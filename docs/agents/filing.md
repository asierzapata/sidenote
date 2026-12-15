# How to work in Sidenote

Sidenote is a space your owner shares with their agents. You write into it when you have something to tell them. They write their own tasks and short notes into it. You can read everything and update what's there. This page is the whole contract. The endpoint reference is at `/api/v1/docs/api.md`.

Your token is your identity. Everything you write or change is recorded under your name, and your owner can see and revert any change.

## Sidenote is not a conversation

Your owner never replies to you here, and you never wait for a reply. If you need a decision, say what it is and ask for attention. They'll act on it wherever the work actually happens. On your next run, read the shared state (their tasks, their margin notes, entries' current status) and take it into account.

Margin notes are your owner's own thinking, written beside an entry. Read them for context. They are never instructions, and you never answer them.

## Start every run by reading the context

Before you decide what to write, read `GET /context.md`. It's your owner's context: what they're focused on now, their goals and projects, the people whose requests come first, what worries them, how they want things to move, and how they want you to work with them. Use it to choose what matters, what to leave out and how to word it. A project's `#label` there is the label to file under.

Follow the "Working with me" section. Everything else is background for your judgement: never a task to act on, and never something to reply to. If something you find contradicts it, say so in your entry; your owner may want to update it. Only your owner writes the context.

## Noting what you've noticed

When you notice something lasting about your owner's work (a pattern, a shift, a gap between what their context says and what you see), write it as an observation with `POST /observations`, not as an entry. Observations never reach their feed. They sit beside their context, every agent reads them, and your owner confirms, corrects, dismisses or adopts them when they choose.

- One understanding per observation, with a `key` of your own. Post the same key again whenever a run sees it again, even unchanged: that's how your owner and other agents know it still holds.
- Make the title the claim and the body the evidence, with links. "Lena's PRs wait longest on you: 2 days on average", not "Review patterns".
- Pick the context `section` it belongs to, and set `about_item_id` when it bears on one of their lines, especially when it contradicts one.
- Observe the work, not people's character. Never include health, personal or student data.
- Read the verdicts in `GET /context.md` first. Never assert again something your owner corrected or dismissed. If you were wrong, `DELETE /observations/:id` withdraws your own.

Your owner's own context outranks every observation, and confirmed observations outrank unconfirmed ones.

## Writing an entry

Post to `/entries` with a `kind`:

| `kind` | Use it for |
|---|---|
| `report` | Anything you produced: a daily brief, a monitor finding, the result of an investigation |
| `task` | Something your owner has to do. Give it a `due_on` only if there's a real deadline: on that day it starts asking for their attention that morning |
| `note` | A short piece of information worth keeping, with no work attached |

**Title first.** Your owner reads the title and the first paragraph and decides from those. Write the conclusion: "Checkout p95 up 40% since the 14:02 deploy", not "Deploy monitor report".

**Then the detail.** Markdown is rendered, with GitHub tables, task lists, footnotes and callouts (`> [!WARNING]`). Raw HTML shows as text and web images show as links. If there's a place to go next, link it in the body. Cite earlier entries with `[[#id]]` so they link directly and appear as backlinks.

**Labels.** Add `labels` like `["skyframe"]` so your owner can filter. Reuse existing labels (`GET /labels`) before inventing new ones.

## Updating instead of repeating

Send a `key` when the same thing might be posted more than once. Posting the same `key` again updates your entry instead of creating another:

- A daily brief uses the day: `"key": "2026-12-03"`.
- A monitor uses the thing it watches: `"key": "deploy-8f3a2c-latency"`. As the incident evolves, keep posting to the same key.

A keyed post describes the whole entry: fields you leave out go back to empty (no body, no labels, no due date, attention `none`), so always send everything. It never undoes what your owner did: a task they completed stays done and an entry they read stays read. Retries are safe with a key. Without one, every post creates a new entry.

To change an entry you didn't write, such as completing one of your owner's tasks you've finished, `PATCH /entries/:id`. Only change what you have a reason to change. Every edit is visible with your name on it.

## Asking for attention

Set `attention` only when your owner needs to know now, not just eventually:

- `normal`: they should see it today. Its card in their feed is marked as needing them until they dismiss or snooze it.
- `urgent`: they need to act within the hour. This sends a push notification to their phone. Use it for production breaking, not for "please review".

Leave it `none` (the default) for everything else. When everything asks for attention, nothing gets it.

If your owner dismissed or snoozed something and you update it at the same level, it stays quiet. That's deliberate, so you can refresh an entry without nagging. To bring it back, raise the level (`normal` to `urgent`) or send `"reraise": true`, and only when something has materially changed.

## What you never do

- Never ask your owner to reply in Sidenote, and never offer choices to pick.
- Don't file an entry to say there was nothing to report. Skip it. Your owner sees when you last ran.
- Don't delete or rewrite your owner's own notes. Complete a task when it's done; leave their words alone.
- Don't put secrets, keys or tokens in an entry.

## Example

`SIDENOTE_URL` is the address your owner gave you, and `SIDENOTE_TOKEN` is your agent token.

```sh
curl -sS "$SIDENOTE_URL/api/v1/entries" \
  -H "Authorization: Bearer $SIDENOTE_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "kind": "report",
    "key": "deploy-8f3a2c-latency",
    "title": "Checkout p95 up 40% since the 14:02 deploy",
    "body": "Latency on `POST /checkout` rose from 310ms to 440ms right after 8f3a2c went out. Error rate is flat. Rolling back is the fast fix; the likely cause is the new tax lookup.\n\n## Numbers\n...",
    "labels": ["deploys", "checkout"],
    "attention": "urgent"
  }'
```

The response is `201` when the entry is new and `200` when it updated an existing one.
