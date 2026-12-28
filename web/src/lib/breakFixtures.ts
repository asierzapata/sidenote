import type { Agent, Entry, EntryDetail, EntryEvent, Home, Label, Rendered } from './api'

export type BreakMode = 'demo' | 'worst' | 'empty' | 'one'

export function readBreakMode(): BreakMode | null {
  if (!import.meta.env.DEV) return null
  const raw = new URLSearchParams(window.location.search).get('data')
  if (raw === 'demo' || raw === 'worst' || raw === 'empty' || raw === 'one') return raw
  return null
}

const WORST_DATE = '2026-09-23' // "Wednesday, 23 September" (longest real weekday + month)

const WORST_AGENTS: Agent[] = [
  {
    id: 1,
    name: 'enterprise-billing-reconciler-v2',
    color: '#c94a38',
    description: 'Reconciles enterprise invoices nightly',
    scope: 'write',
    expected_interval_minutes: 60,
    last_seen_at: new Date(Date.now() - 420 * 60_000).toISOString(),
    created_at: '2025-01-01T00:00:00Z',
    quiet: true,
    connected_app: "Enterprise Gemini for Workspace (Reconciler pilot)",
  },
  {
    id: 2,
    name: 'a',
    color: '#2b6cb0',
    description: '',
    scope: 'read',
    expected_interval_minutes: 1440,
    last_seen_at: new Date(Date.now() - 10_000).toISOString(),
    created_at: '2025-01-01T00:00:00Z',
    quiet: false,
    connected_app: null,
  },
  {
    id: 3,
    name: 'northwind-ci-deployment-sentinel',
    color: '#2d7a56',
    description: 'Watches CI deploys',
    scope: 'write',
    expected_interval_minutes: 15,
    last_seen_at: null,
    created_at: '2025-01-01T00:00:00Z',
    quiet: true,
    connected_app: null,
  },
  {
    id: 4,
    name: 'benachrichtigungseinstellungen-reconciler-v12-eu-west',
    color: '#6b5ba8',
    description: '',
    scope: 'write',
    expected_interval_minutes: 43200,
    last_seen_at: '2025-01-01T08:15:00Z',
    created_at: '2024-06-12T10:00:00Z',
    quiet: true,
    connected_app: null,
  },
  {
    id: 5,
    name: 'نور-الهدى-watcher',
    color: '#2f7f87',
    description: '',
    scope: 'read',
    expected_interval_minutes: null,
    last_seen_at: new Date(Date.now() - 25 * 60_000).toISOString(),
    created_at: '2026-01-05T14:30:00Z',
    quiet: false,
    connected_app: null,
  },
]

const WORST_LABELS: Label[] = [
  { id: 1, name: 'customer-feedback-enterprise-app', count: 1284 },
  { id: 2, name: 'benachrichtigungseinstellungen', count: 42 },
  { id: 3, name: 'a', count: 1 },
  { id: 4, name: 'production-checkout-latency-ops', count: 19 },
  { id: 5, name: 'q3-security-audit-2026', count: 7 },
  { id: 6, name: 'deploys', count: 1000000 },
  { id: 7, name: 'work', count: 3 },
  { id: 8, name: 'infra', count: 9 },
]

const TWELVE_LABELS = [
  'customer-feedback-enterprise-app',
  'benachrichtigungseinstellungen',
  'production-checkout-latency-ops',
  'q3-security-audit-2026',
  'deploys',
  'checkout',
  'payments',
  'oncall',
  'frontend',
  'backend',
  'billing',
  'a',
]

const LONG_URL =
  'https://example.com/workspaces/northwind-industries-holdings/projects/q3-enterprise-launch/incidents/9f8e7d6c-5b4a-4c3d-8e2f-1a0b9c8d7e6f?tab=timeline&filter=unresolved'

const WORST_ENTRIES: Entry[] = [
  {
    id: 9001,
    kind: 'report',
    title:
      'Aleksandra Wiśniewska-Kowalczyk escalated checkout latency from bartholomew.fitzgerald@northwind-industries-holdings.example.com on Q3 Board Deck — FINAL (revised) v12 [approved by legal].pdf after deploy 9f8e7d6c-5b4a-4c3d-8e2f-1a0b9c8d7e6f',
    summary: '',
    body: `${LONG_URL}\n\n`.repeat(15),
    author: { kind: 'agent', id: 1, name: 'enterprise-billing-reconciler-v2', color: '#c94a38' },
    key: 'worst-1',
    parent_id: null,
    labels: TWELVE_LABELS,
    due_on: null,
    done_at: null,
    later_at: null,
    attention: 'urgent',
    agent_attention: 'urgent',
    owner_attention: 'none',
    asking: true,
    due_asking: false,
    dismissed_at: null,
    snoozed_until: null,
    read_at: null,
    edited_since_read: true,
    surfaced_at: '2026-09-23T23:59:00Z',
    created_at: '2026-09-21T08:00:00Z',
    updated_at: '2026-09-23T23:59:00Z',
  },
  {
    id: 9002,
    kind: 'task',
    title: 'Đặng Thị Ngọc Hân — verify <script>alert(1)</script> &amp; **bold** with 👩🏽‍💻 Priya',
    summary: '',
    body: 'Check IMG_20250914_183022_HDR_portrait_edited_edited.HEIC and bartholomew.fitzgerald@northwind-industries-holdings.example.com',
    author: { kind: 'owner' },
    key: null,
    parent_id: null,
    labels: ['customer-feedback-enterprise-app', 'work'],
    due_on: '2025-07-30',
    done_at: null,
    later_at: null,
    attention: 'normal',
    agent_attention: 'none',
    owner_attention: 'normal',
    asking: true,
    due_asking: false,
    dismissed_at: null,
    snoozed_until: null,
    read_at: '2026-09-23T14:00:00Z',
    edited_since_read: false,
    surfaced_at: '2026-09-23T14:00:00Z',
    created_at: '2026-09-23T14:00:00Z',
    updated_at: '2026-09-23T14:00:00Z',
  },
  {
    id: 9003,
    kind: 'note',
    title: 'J',
    summary: '',
    body: '',
    author: { kind: 'agent', id: 2, name: 'a', color: '#2b6cb0' },
    key: null,
    parent_id: null,
    labels: [],
    due_on: null,
    done_at: null,
    later_at: null,
    attention: 'none',
    agent_attention: 'none',
    owner_attention: 'none',
    asking: false,
    due_asking: false,
    dismissed_at: null,
    snoozed_until: null,
    read_at: null,
    edited_since_read: false,
    surfaced_at: '2026-09-23T09:05:00Z',
    created_at: '2026-09-23T09:05:00Z',
    updated_at: '2026-09-23T09:05:00Z',
  },
  {
    id: 9004,
    kind: 'report',
    title: 'نور الهدى عبد الرحمن — مراجعة أداء الخدمة بعد التحديث الجديد 王秀英',
    summary: '',
    body: 'نور الهدى عبد الرحمن أرسلت ملاحظات حول الأداء والاستجابة في الواجهة العربية مع 王秀英.',
    author: { kind: 'agent', id: 3, name: 'northwind-ci-deployment-sentinel', color: '#2d7a56' },
    key: null,
    parent_id: null,
    labels: ['a'],
    due_on: null,
    done_at: null,
    later_at: null,
    attention: 'none',
    agent_attention: 'none',
    owner_attention: 'none',
    asking: false,
    due_asking: false,
    dismissed_at: null,
    snoozed_until: '2026-10-14T08:00:00Z',
    read_at: '2026-09-23T08:15:00Z',
    edited_since_read: false,
    surfaced_at: '2026-09-23T08:00:00Z',
    created_at: '2026-09-23T08:00:00Z',
    updated_at: '2026-09-23T08:00:00Z',
  },
]

const WORST_TASKS: Entry[] = [
  WORST_ENTRIES[1]!,
  {
    ...WORST_ENTRIES[1]!,
    id: 9101,
    title: 'Benachrichtigungseinstellungenüberprüfung für bartholomew.fitzgerald@northwind-industries-holdings.example.com',
    due_on: '2026-09-22',
    author: { kind: 'agent', id: 1, name: 'enterprise-billing-reconciler-v2', color: '#c94a38' },
    asking: false,
    due_asking: false,
  },
  {
    ...WORST_ENTRIES[1]!,
    id: 9102,
    title: 'J',
    due_on: null,
    asking: false,
    due_asking: false,
  },
  {
    ...WORST_ENTRIES[1]!,
    id: 9103,
    title: 'Done task with Đặng Thị Ngọc Hân',
    done_at: '2026-09-23T10:00:00Z',
    later_at: null,
    asking: false,
    due_asking: false,
  },
]

const WORST_UPCOMING: Entry[] = [
  {
    ...WORST_ENTRIES[0]!,
    id: 9201,
    title: 'Q3 Board Deck — FINAL (revised) v12 [approved by legal].pdf',
    snoozed_until: '2028-03-15T08:00:00Z',
    asking: false,
    due_asking: false,
  },
  {
    ...WORST_ENTRIES[1]!,
    id: 9202,
    title: 'Benachrichtigungseinstellungen',
    due_on: '2026-09-24',
    asking: false,
    due_asking: false,
  },
]

export function getBreakFixture(mode: Exclude<BreakMode, 'demo'>): { home: Home; labels: Label[] } {
  if (mode === 'empty') {
    return {
      home: { date: WORST_DATE, feed: [], tasks: [], upcoming: [], agents: [] },
      labels: [],
    }
  }
  if (mode === 'one') {
    return {
      home: {
        date: WORST_DATE,
        feed: [WORST_ENTRIES[2]!],
        tasks: [WORST_TASKS[2]!],
        upcoming: [WORST_UPCOMING[1]!],
        agents: [WORST_AGENTS[1]!],
      },
      labels: [WORST_LABELS[2]!],
    }
  }
  return {
    home: {
      date: WORST_DATE,
      feed: WORST_ENTRIES,
      tasks: WORST_TASKS,
      upcoming: WORST_UPCOMING,
      agents: WORST_AGENTS,
    },
    labels: WORST_LABELS,
  }
}

const WORST_DETAIL_HTML = `<p>Escalation from <code>bartholomew.fitzgerald@northwind-industries-holdings.example.com</code> regarding <a href="${LONG_URL}">${LONG_URL}</a> and <code>IMG_20250914_183022_HDR_portrait_edited_edited.HEIC</code>.</p>
<h2>1. Benachrichtigungseinstellungenüberprüfung &amp; Đặng Thị Ngọc Hân</h2>
<p>Aleksandra Wiśniewska-Kowalczyk confirmed latency spikes across EU billing shards after deploy <code>9f8e7d6c-5b4a-4c3d-8e2f-1a0b9c8d7e6f</code>.</p>
<h3>1.1 Sub-region breakdown (northwind-industries-holdings)</h3>
<table>
<thead><tr><th>Region / Shard</th><th>Endpoint</th><th class="align-right">Before</th><th class="align-right">After</th><th class="align-right">p99</th><th class="align-right">Queue</th><th>Owner</th></tr></thead>
<tbody>
<tr><td>eu-central-1-billing-primary</td><td><code>POST /api/v1/checkout/calculate-vat</code></td><td class="align-right">120ms</td><td class="align-right">440ms</td><td class="align-right">1,284ms</td><td class="align-right">12,345,678</td><td>Aleksandra Wiśniewska-Kowalczyk</td></tr>
<tr><td>eu-west-1-billing-failover</td><td><code>POST /api/v1/checkout/commit</code></td><td class="align-right">98ms</td><td class="align-right">310ms</td><td class="align-right">910ms</td><td class="align-right">42,901</td><td>Đặng Thị Ngọc Hân</td></tr>
</tbody>
</table>
<h2>2. نور الهدى عبد الرحمن — مراجعة الأداء 王秀英</h2>
<p>نور الهدى عبد الرحمن أرسلت ملاحظات حول الأداء والاستجابة في الواجهة العربية مع 👩🏽‍💻 Priya و 王秀英.</p>
<h3>2.1 Escaping &amp; literal markup check</h3>
<p>Literal tokens must stay escaped: &lt;script&gt;alert(1)&lt;/script&gt; &amp;amp; **bold**.</p>
<blockquote class="markdown-alert-warning"><p>Unbreakable link inside warning callout: ${LONG_URL}</p></blockquote>
<h2>3. Q3 Board Deck — FINAL (revised) v12 [approved by legal].pdf</h2>
<pre><code>curl -H "Authorization: Bearer sn_redacted" "${LONG_URL}&amp;shard=eu-central-1-billing-primary"</code></pre>
<h2>4. Rollback checklist</h2>
<ul>
<li><input type="checkbox" disabled />Notify bartholomew.fitzgerald@northwind-industries-holdings.example.com</li>
<li><input type="checkbox" disabled />Verify Benachrichtigungseinstellungen in staging</li>
</ul>`

const WORST_NOTES: Rendered[] = [
  {
    ...WORST_ENTRIES[2]!,
    id: 9501,
    parent_id: 9001,
    author: { kind: 'owner' },
    title: '',
    summary: '',
    body: `Contact bartholomew.fitzgerald@northwind-industries-holdings.example.com and check ${LONG_URL}`,
    summary_html: '',
    body_html: `<p>Contact bartholomew.fitzgerald@northwind-industries-holdings.example.com and check <a href="${LONG_URL}">${LONG_URL}</a></p>`,
    created_at: '2026-09-23T23:41:00Z',
  },
  {
    ...WORST_ENTRIES[2]!,
    id: 9502,
    parent_id: 9001,
    author: { kind: 'owner' },
    title: '',
    summary: '',
    body: 'Đặng Thị Ngọc Hân + نور الهدى عبد الرحمن confirmed 1,284 retries.',
    summary_html: '',
    body_html: '<p>Đặng Thị Ngọc Hân + نور الهدى عبد الرحمن confirmed 1,284 retries.</p>',
    created_at: '2026-09-23T23:52:00Z',
  },
]

const WORST_HISTORY: EntryEvent[] = [
  {
    id: 9601,
    entry_id: 9001,
    actor: { kind: 'agent', id: 1, name: 'enterprise-billing-reconciler-v2', color: '#c94a38' },
    action: 'created',
    before: null,
    after: { title: 'Initial incident report' },
    at: '2026-09-21T08:00:00Z',
  },
  {
    id: 9602,
    entry_id: 9001,
    actor: { kind: 'agent', id: 1, name: 'enterprise-billing-reconciler-v2', color: '#c94a38' },
    action: 'raised',
    before: { attention: 'none' },
    after: { attention: 'urgent' },
    at: '2026-09-23T22:10:00Z',
  },
  {
    id: 9603,
    entry_id: 9001,
    actor: { kind: 'agent', id: 1, name: 'enterprise-billing-reconciler-v2', color: '#c94a38' },
    action: 'edited',
    before: {
      title: 'Checkout latency alert from bartholomew.fitzgerald@northwind-industries-holdings.example.com',
      summary: '',
      body: `Old trace: ${LONG_URL}`,
    },
    after: {
      title: WORST_ENTRIES[0]!.title,
      summary: '',
      body: `Updated trace with Benachrichtigungseinstellungenüberprüfung: ${LONG_URL}`,
    },
    at: '2026-09-23T23:55:00Z',
  },
  {
    id: 9604,
    entry_id: 9001,
    actor: { kind: 'owner' },
    action: 'snoozed',
    before: { snoozed_until: null },
    after: { snoozed_until: '2028-03-15T08:00:00Z' },
    at: '2026-09-23T23:58:00Z',
  },
]

export function getEntryBreakFixture(mode: Exclude<BreakMode, 'demo'>): {
  entry: EntryDetail
  events: EntryEvent[]
} {
  if (mode === 'empty') {
    return {
      entry: {
        ...WORST_ENTRIES[2]!,
        id: 9900,
        title: '',
        summary: '',
        body: '',
        summary_html: '',
        body_html: '',
        key: null,
        labels: [],
        due_on: null,
        asking: false,
    due_asking: false,
        edited_since_read: false,
        read_at: '2026-09-23T09:05:00Z',
        notes: [],
        unseen_changes: null,
      },
      events: [],
    }
  }
  if (mode === 'one') {
    return {
      entry: {
        ...WORST_ENTRIES[2]!,
        id: 1,
        kind: 'task',
        title: 'J',
        summary: '',
        body: '## Single heading\n\nJust one line.',
        summary_html: '',
        body_html: '<h2>Single heading</h2><p>Just one line.</p>',
        key: 'a',
        labels: ['a'],
        due_on: '2026-09-23',
        asking: true,
    due_asking: false,
        attention: 'normal',
        read_at: '2026-09-23T09:00:00Z',
        edited_since_read: true,
        notes: [{ ...WORST_NOTES[0]!, id: 9599, body: 'J', body_html: '<p>J</p>' }],
        unseen_changes: { since: '2026-09-23T09:00:00Z', events: [9699], before: { title: 'K' }, before_body_html: null },
      },
      events: [
        {
          id: 9699,
          entry_id: 1,
          actor: { kind: 'agent', id: 2, name: 'a', color: '#2b6cb0' },
          action: 'edited',
          before: { title: 'K' },
          after: { title: 'J' },
          at: '2026-09-23T09:05:00Z',
        },
      ],
    }
  }
  return {
    entry: {
      ...WORST_ENTRIES[0]!,
      kind: 'task',
      key: 'northwind-checkout-latency-incident-9f8e7d6c-5b4a-4c3d-8e2f-1a0b9c8d7e6f',
      due_on: '2025-07-30',
      read_at: '2026-09-23T22:00:00Z',
      edited_since_read: true,
      summary_html: '',
      body_html: WORST_DETAIL_HTML,
      notes: WORST_NOTES,
      unseen_changes: {
        since: '2026-09-23T22:00:00Z',
        events: WORST_HISTORY.filter((e) => e.actor.kind !== 'owner' && e.action !== 'created').map((e) => e.id),
        before: { labels: [], due_on: null, title: 'Untitled' },
        before_body_html: '<p>An earlier, much shorter body.</p>',
      },
    },
    events: WORST_HISTORY,
  }
}
