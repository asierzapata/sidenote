// Fills a local Sidenote with agents and realistic entries, through the API.
//
//   SIDENOTE_URL=http://127.0.0.1:3000 SIDENOTE_OWNER_KEY=sn_... node scripts/seed.mjs
//
// Safe to run again: existing agents are reused (their tokens are rotated, since tokens
// are only shown once), agent entries have keys, and my own entries are skipped when one
// with the same title exists.

const base = `${process.env.SIDENOTE_URL ?? 'http://127.0.0.1:3000'}/api/v1`
const owner = process.env.SIDENOTE_OWNER_KEY
if (!owner) {
  console.error('Set SIDENOTE_OWNER_KEY to the key `sidenote init` printed.')
  process.exit(1)
}

async function api(token, method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
  })
  const json = res.status === 204 ? null : await res.json()
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(json)}`)
  return json
}

const today = new Date().toISOString().slice(0, 10)
const inDays = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)

const agents = {
  'daily-brief': { expected_interval_minutes: 24 * 60 },
  'prod-monitor': { expected_interval_minutes: 60 },
  'skyframe-ci': {},
  'inbox-triage': { expected_interval_minutes: 24 * 60 },
}

const { agents: existing } = await api(owner, 'GET', '/agents')
const tokens = {}
for (const [name, settings] of Object.entries(agents)) {
  const found = existing.find((a) => a.name === name)
  tokens[name] = found
    ? (await api(owner, 'POST', `/agents/${found.id}/rotate`)).token
    : (await api(owner, 'POST', '/agents', { name, ...settings })).token
}

const posts = [
  ['daily-brief', {
    kind: 'report',
    key: today,
    labels: ['brief'],
    title: 'Quiet morning; prepare the 15:00 with Lena and review two PRs',
    summary: '**15:00 Lena**, caching RFC. Read section 3 first.\n\n- [ ] Review the export flow PR\n- [ ] Review the onboarding PR',
    body: `Nothing urgent came in overnight. Your 15:00 with Lena is about the caching RFC, so section 3 is worth reading before then.

## Calendar

| Time | What | Notes |
|---|---|---|
| 10:00 | Design review | Bring the onboarding numbers |
| 15:00 | Lena | Caching RFC, section 3 |
| 17:00 | Dentist | Leave by 16:30 |

## Waiting on you

- [ ] Lena's PR on the export flow
- [ ] The Q4 numbers, due today

> [!NOTE]
> The hosting plan renews on Friday at the new price.`,
  }],
  ['prod-monitor', {
    kind: 'report',
    key: 'deploy-77c1e0-health',
    labels: ['deploys'],
    title: 'Deploy 77c1e0 looks healthy after 30 minutes',
    body: 'p95 310ms, errors 0.02%, no new Sentry issues.',
  }],
  ['prod-monitor', {
    kind: 'report',
    key: 'deploy-8f3a2c-latency',
    labels: ['deploys', 'checkout'],
    attention: 'urgent',
    title: 'Checkout p95 up 40% since the 14:02 deploy',
    body: `Latency on \`POST /checkout\` rose from 310ms to 440ms right after 8f3a2c went out. Error rate is flat.

Rolling back is the fast fix; the likely cause is the new tax lookup, which now runs once per line item.

| | Before | After |
|---|---|---|
| p50 | 120ms | 180ms |
| p95 | 310ms | 440ms |
| Errors | 0.02% | 0.02% |`,
  }],
  ['skyframe-ci', {
    kind: 'report',
    key: `build-${today}`,
    labels: ['skyframe'],
    title: 'Skyframe build is green; two flaky tests left',
    body: '`planner/reorder.test.ts` and `planner/drag.test.ts` failed once each in 20 runs.',
  }],
  ['skyframe-ci', {
    kind: 'task',
    key: 'flaky-planner-tests',
    labels: ['skyframe'],
    due_on: inDays(2),
    title: 'Decide whether to quarantine the two flaky planner tests',
  }],
  ['inbox-triage', {
    kind: 'note',
    key: `podcast-${today}`,
    attention: 'normal',
    title: 'The podcast invitation for 14 January needs an answer by Friday',
    body: 'They want 45 minutes on the editor. The email is starred in your inbox.',
  }],
]

for (const [agent, entry] of posts) {
  const saved = await api(tokens[agent], 'POST', '/entries', entry)
  console.log(`#${saved.id} ${agent}: ${saved.title}`)
}

const mine = [
  { kind: 'task', title: 'Send Q4 numbers to Lena before the 15:00', due_on: today, attention: 'normal', labels: ['work'] },
  { kind: 'task', title: "Review Lena's PR on the export flow", due_on: today, labels: ['work'] },
  { kind: 'task', title: 'Read section 3 of the caching RFC', due_on: today },
  { kind: 'task', title: 'Book the passport appointment', due_on: inDays(-2) },
  { kind: 'note', title: 'Idea: the brief could link straight to the PRs it mentions' },
]

const { entries: ownEntries } = await api(owner, 'GET', '/entries?author=owner&limit=200')
for (const entry of mine) {
  if (ownEntries.some((e) => e.title === entry.title)) continue
  const saved = await api(owner, 'POST', '/entries', entry)
  console.log(`#${saved.id} you: ${saved.title}`)
}

// A margin note on the brief, once.
const { entries: briefs } = await api(owner, 'GET', '/entries?author=daily-brief&limit=1')
const brief = await api(owner, 'GET', `/entries/${briefs[0].id}`)
if (brief.notes.length === 0) {
  await api(owner, 'POST', `/entries/${brief.id}/notes`, { body: 'Ask Lena whether section 3 still applies after the CDN change.' })
}

// Context: what I'm thinking, once per title.
const { agents: live } = await api(owner, 'GET', '/agents')
const briefId = live.find((a) => a.name === 'daily-brief')?.id
const context = [
  { section: 'now', title: 'Skyframe beta goes to the first ten teams on Thursday', due_on: inDays(5),
    body: 'Anything that touches onboarding or the export flow matters more than usual this week.' },
  { section: 'now', title: 'Out Friday afternoon', due_on: inDays(6) },
  { section: 'goal', title: 'Skyframe in front of 50 teams by the end of January', due_on: inDays(55),
    body: 'Measured by teams that export at least once a week, not signups.' },
  { section: 'goal', title: 'Hand the caching work to Lena so it runs without me' },
  { section: 'project', title: 'Skyframe beta, as tech lead', status: 'at_risk', label: 'skyframe',
    body: 'The export flow is the risk: two bugs from the last cohort are still open.' },
  { section: 'project', title: 'Caching RFC, reviewing for Lena', status: 'on_track', label: 'work' },
  { section: 'person', title: 'Lena: her reviews and questions come first',
    body: 'She is taking over caching. Unblocking her is worth more than my own tasks.' },
  { section: 'radar', title: 'Export bugs could sink the beta’s first impression', status: 'worry' },
  { section: 'radar', title: 'The brief could open the PRs it mentions straight in review', status: 'opportunity' },
  { section: 'radar', title: 'Do we keep two renderers through Q1?', status: 'question' },
  { section: 'direction', title: 'New UI goes into components, never the legacy views', status: 'principle',
    body: 'If a change needs a legacy view, it moves that view to components first.' },
  { section: 'direction', title: 'No new endpoints in the monolith', status: 'decision' },
  { section: 'preference', title: 'Skip coffee breaks and optional all-hands in the brief', agent_id: briefId },
  { section: 'preference', title: 'Put design sessions and talks I give first' },
  { section: 'preference', title: 'Write in English, short sentences, the conclusion first' },
]
const { items: ownContext } = await api(owner, 'GET', '/context?archived=true')
for (const item of context) {
  if (ownContext.some((i) => i.title === item.title)) continue
  const saved = await api(owner, 'POST', '/context/items', item)
  console.log(`context ${saved.section}: ${saved.title}`)
}

// What agents noticed, keyed so a rerun only counts them as seen again.
const { items: contextNow } = await api(owner, 'GET', '/context')
const skyframe = contextNow.find((i) => i.title.startsWith('Skyframe beta, as tech lead'))?.id
const noticed = [
  ['daily-brief', { key: 'reviews-for-lena', section: 'person',
    title: 'Lena’s PRs wait longest on you: 2 days on average this week',
    body: 'Her export PR waited 3 days and the caching PR 2. Your other reviews took under a day.' }],
  ['daily-brief', { key: 'tuesday-meetings', section: 'now',
    title: 'Tuesdays have no focus block left before 16:00',
    body: 'The last three Tuesdays filled with design reviews and 1:1s by Monday evening.' }],
  ['skyframe-ci', { key: 'export-flaky', section: 'project', about_item_id: skyframe,
    title: 'Skyframe’s export tests fail one run in five, which is what’s putting the beta at risk',
    body: '14 of the last 70 runs failed in `export.spec.ts`, always on the PDF step.' }],
  ['inbox-triage', { key: 'ai-components', section: 'radar',
    title: 'Three teams asked this month whether AI features can ship as components',
    body: 'Threads from Growth, Content and Platform, all asking for the same thing in different words.' }],
]
for (const [agent, observation] of noticed) {
  const saved = await api(tokens[agent], 'POST', '/observations', observation)
  console.log(`noticed by ${agent}: ${saved.title}`)
}
