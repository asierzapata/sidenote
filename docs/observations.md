# Observations: what agents notice about my work

[Context](context.md) is what *I* write about my work. Entries are what agents write *to me*: one-off things, some of which ask for my attention. Between the two sits something neither covers: what an agent has come to understand about my work from everything it reads. Granola's agent brief is all inference and I can't steer it. Sidenote's Context is all mine and agents can't add to it. Observations are the middle: agents write them, mainly for themselves and each other, and I can see them, confirm them, correct them or throw them away.

They do three things:

1. **Richer context without more writing.** Agents fill in what I'd never get round to writing: "Thais's requests get answered within the hour", "Fabric reviews take most of Tuesday".
2. **A mirror.** I see how agents perceive my work. If the brief thinks Projections is on track and I know it isn't, I can see that before it shapes a week of briefs.
3. **Steering.** Correcting an observation teaches every agent at once. My own Context items steer them too: when I write something, observations that contradict it lose.

## What an observation is

A short claim an agent infers from what it reads, with the evidence:

> **Fabric work has moved from your projects into your reviews.** You reviewed 6 Fabric PRs this week and wrote none, and Fabric isn't in your Projects. *(daily-brief, seen 4 times since 28 Nov)*

| Field | Meaning |
|---|---|
| `section` | Which Context section it would belong to: the same seven, so it sits beside my own lines |
| `title` | The claim, in one line |
| `body` | Evidence and reasoning, with links to entries, PRs and threads |
| `about_item_id` | Optional: the Context item it agrees with, adds to or contradicts |
| `key` | Per agent, like an entry's key. Posting it again updates the observation and counts as seeing it again |
| `seen` | How many runs have reaffirmed it, and when it was last reaffirmed |
| `verdict` | Mine: none yet, **confirmed**, **corrected** (with my note), **dismissed**, or **adopted** (promoted to my Context) |

## Lifecycle: outside the inbox

- **Never in the feed, never asks for attention, never pushes.** An observation is not a message to me. It waits on the Context page until I care to look.
- **Agents write freely**, with a key, so an understanding evolves in one place instead of piling up. Every run that sees it again bumps `seen`. Ones nobody reaffirms for 30 days fade: agents stop reading them unless I've confirmed them.
- **My verdicts are the only steering.**
  - *Confirm*: "yes, that's right". Agents treat it as nearly as strong as my own words.
  - *Correct*: I write one line ("Fabric reviews are a favour to Diana, not my project"). Agents read the correction and must not reassert the claim. The correction becomes context in its own right.
  - *Dismiss*: "not useful". Agents don't repeat that key.
  - *Adopt*: copies it into my Context as my own line, which I can edit. The observation links to it and retires.
- **Precedence**, as agents read it: my Context > confirmed observations > unreviewed observations. Corrections and dismissals appear as "don't assume this".

## How it looks

On the Context page, observations sit **inside each section, under my own lines**, in a lighter register: the agent's dot and name, "noticed · seen 4×", and Confirm, Correct, Dismiss and Adopt in the inspector. Seeing the agent's read right under my own words is what makes the mirror useful. When an observation contradicts one of my items, that item's inspector says so ("daily-brief thinks this is at risk").

The bar meta gets a quiet count ("3 new observations"), with no badge or dot, in line with "Calm". A `Mine | Noticed` filter shows only one or the other. "As agents read it" gains a second part, **What agents have noticed**, so I can see exactly what they pass between each other.

## For agents

```
GET   /context                       includes observations; updated_at reflects both Context and Observations
GET   /context.md                    ends with "What agents have noticed"
GET   /observations?verdict=&agent=  all of them, with verdicts and corrections
POST  /observations                  { key, section, title, body, about_item_id? }: upsert per agent (write scope); reposting = seen again
DELETE /observations/:id             an agent withdrawing its own observation (write scope)
POST  /observations/:id/verdict      { verdict, note? }                          owner (adopt is atomic)
```

Filing rules to add: observe patterns in the work, not judgements of people; always cite evidence; never put health, personal or student data in one; read verdicts before posting, and never reassert something I corrected or dismissed; one observation per understanding, kept current with its key.

## Decisions

1. **Shared.** Every agent reads every observation, whoever wrote it.
2. **Unreviewed ones count**, as hints marked "unconfirmed", below confirmed ones and below my own words. They fade after 30 days without being seen again.
3. **Inside Context's sections**, under my own lines, with an `All | Mine | Noticed` filter.
