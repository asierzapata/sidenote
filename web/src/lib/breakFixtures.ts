import type { Agent, Entry, Home, Label } from './api'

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
    expected_interval_minutes: 60,
    last_seen_at: new Date(Date.now() - 420 * 60_000).toISOString(),
    created_at: '2025-01-01T00:00:00Z',
    quiet: true,
  },
  {
    id: 2,
    name: 'a',
    color: '#2b6cb0',
    expected_interval_minutes: 1440,
    last_seen_at: new Date(Date.now() - 10_000).toISOString(),
    created_at: '2025-01-01T00:00:00Z',
    quiet: false,
  },
  {
    id: 3,
    name: 'northwind-ci-deployment-sentinel',
    color: '#2d7a56',
    expected_interval_minutes: 15,
    last_seen_at: null,
    created_at: '2025-01-01T00:00:00Z',
    quiet: true,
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
    body: `${LONG_URL}\n\n`.repeat(15),
    author: { kind: 'agent', id: 1, name: 'enterprise-billing-reconciler-v2', color: '#c94a38' },
    key: 'worst-1',
    parent_id: null,
    labels: TWELVE_LABELS,
    due_on: null,
    done_at: null,
    attention: 'urgent',
    agent_attention: 'urgent',
    owner_attention: 'none',
    asking: true,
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
    body: 'Check IMG_20250914_183022_HDR_portrait_edited_edited.HEIC and bartholomew.fitzgerald@northwind-industries-holdings.example.com',
    author: { kind: 'owner' },
    key: null,
    parent_id: null,
    labels: ['customer-feedback-enterprise-app', 'work'],
    due_on: '2025-07-30',
    done_at: null,
    attention: 'normal',
    agent_attention: 'none',
    owner_attention: 'normal',
    asking: true,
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
    body: '',
    author: { kind: 'agent', id: 2, name: 'a', color: '#2b6cb0' },
    key: null,
    parent_id: null,
    labels: [],
    due_on: null,
    done_at: null,
    attention: 'none',
    agent_attention: 'none',
    owner_attention: 'none',
    asking: false,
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
    body: 'نور الهدى عبد الرحمن أرسلت ملاحظات حول الأداء والاستجابة في الواجهة العربية مع 王秀英.',
    author: { kind: 'agent', id: 3, name: 'northwind-ci-deployment-sentinel', color: '#2d7a56' },
    key: null,
    parent_id: null,
    labels: ['a'],
    due_on: null,
    done_at: null,
    attention: 'none',
    agent_attention: 'none',
    owner_attention: 'none',
    asking: false,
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
  },
  {
    ...WORST_ENTRIES[1]!,
    id: 9102,
    title: 'J',
    due_on: null,
    asking: false,
  },
  {
    ...WORST_ENTRIES[1]!,
    id: 9103,
    title: 'Done task with Đặng Thị Ngọc Hân',
    done_at: '2026-09-23T10:00:00Z',
    asking: false,
  },
]

const WORST_UPCOMING: Entry[] = [
  {
    ...WORST_ENTRIES[0]!,
    id: 9201,
    title: 'Q3 Board Deck — FINAL (revised) v12 [approved by legal].pdf',
    snoozed_until: '2028-03-15T08:00:00Z',
    asking: false,
  },
  {
    ...WORST_ENTRIES[1]!,
    id: 9202,
    title: 'Benachrichtigungseinstellungen',
    due_on: '2026-09-24',
    asking: false,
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
