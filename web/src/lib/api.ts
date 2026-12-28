// The one way the web app talks to the server. Types mirror src/entries.rs, src/agents.rs
// and src/api.rs.

import { forgetKey, ownerKey } from './auth'
import { clientId } from './client'

export type Kind = 'note' | 'task' | 'report'
export type Level = 'none' | 'normal' | 'urgent'

export type Author =
  | { kind: 'owner' }
  | { kind: 'agent'; id: number; name: string; color: string; description?: string }
  | { kind: 'system' }

export interface Entry {
  id: number
  kind: Kind
  title: string
  /** The middle length, in markdown: what a ticket shows. Empty when its author wrote none. */
  summary: string
  body: string
  author: Author
  key: string | null
  parent_id: number | null
  labels: string[]
  due_on: string | null
  done_at: string | null
  /** When the task was put aside, while it's in Later. */
  later_at: string | null
  /** The level it asks at: the higher of the agents' and mine. */
  attention: Level
  agent_attention: Level
  owner_attention: Level
  asking: boolean
  /** Asking because its due day has come. */
  due_asking: boolean
  dismissed_at: string | null
  snoozed_until: string | null
  read_at: string | null
  edited_since_read: boolean
  surfaced_at: string
  created_at: string
  updated_at: string
  /** Set only on entries listed from the trash. */
  deleted_at?: string | null
}

export interface Rendered extends Entry {
  summary_html: string
  body_html: string
}

/** Changes others made since I last said I'd seen them. `before` holds the fields that
 * differ from the entry as it was then, with history's names (`attention` is the agents'). */
export interface UnseenChanges {
  since: string
  events: number[]
  before: Partial<Record<ChangeField, unknown>>
  before_body_html: string | null
}

export type ChangeField = 'kind' | 'title' | 'summary' | 'body' | 'labels' | 'due_on' | 'done_at' | 'later_at' | 'attention' | 'owner_attention'

export interface EntryRef {
  id: number
  title: string
  kind: Kind
  author: Author
  created_at: string
}

export interface EntryDetail extends Rendered {
  notes: Rendered[]
  unseen_changes: UnseenChanges | null
  mentioned_in?: EntryRef[]
}

export type SearchScope = 'all' | 'asking' | 'open' | 'later' | 'unread' | 'deleted'

export interface SearchPage {
  entries: Entry[]
  next_cursor: number | null
}

export interface Attachment {
  id: string
  filename: string
  mime_type: string
  size_bytes: number
  url: string
  markdown: string
}

export type Action =
  | 'created' | 'edited' | 'completed' | 'reopened' | 'raised'
  | 'dismissed' | 'snoozed' | 'reverted' | 'deleted' | 'restored'

export interface EntryEvent {
  id: number
  entry_id: number
  actor: Author
  action: Action
  before: Record<string, unknown> | null
  after: Record<string, unknown> | null
  at: string
}

export interface EventDetail extends EntryEvent {
  before_body_html: string | null
  after_body_html: string | null
}

export type AgentScope = 'write' | 'read'

export interface Agent {
  id: number
  name: string
  color: string
  description: string
  scope: AgentScope
  expected_interval_minutes: number | null
  last_seen_at: string | null
  created_at: string
  quiet: boolean
  /** The chat app connected as this agent through OAuth, such as "Gemini". */
  connected_app: string | null
}

export interface DeviceKey {
  id: number
  name: string
  scope: string
  created_at: string
  last_used_at: string | null
}

/** Which pushes a device takes: nothing, urgent entries only, or everything an agent files that asks. */
export type PushLevel = 'off' | 'urgent' | 'all'

export interface PushSubscriptionRecord {
  id: number
  endpoint: string
  user_agent: string
  level: PushLevel
  created_at: string
  last_ok_at: string | null
}

export type Channel = 'push' | 'printer'

/** What a destination receives: entries at `min_level` or above (`none` is everything), with
 * `label` if it's set. */
export interface DestinationFilter {
  min_level: Level
  label: string | null
}

/** A place outside the app where entries reach me. Mirrors src/destinations.rs. */
export interface Destination {
  id: number
  channel: Channel
  name: string
  enabled: boolean
  status: 'working' | 'retrying' | 'needs_you' | 'off'
  problem: string | null
  filters: DestinationFilter[]
  /** A push device's browser, and the address that identifies it. */
  user_agent: string | null
  endpoint: string | null
  /** A printer's address. Its token never comes back, only whether there is one. */
  address: string | null
  has_token: boolean
  created_at: string
  last_ok_at: string | null
}

export interface Delivery {
  id: number
  entry_id: number
  title: string
  state: 'waiting' | 'sending' | 'sent' | 'failed' | 'dropped'
  attempts: number
  next_attempt_at: string | null
  error: string | null
  created_at: string
  finished_at: string | null
}

/** What checking or testing a destination found, in words. */
export interface CheckResult {
  ok: boolean
  message: string
}

/** A line of a day: one event, or back-to-back edits by one author folded together. */
export interface Happened {
  entry_id: number
  title: string
  deleted: boolean
  on_note: boolean
  actor: Author
  action: Action
  at: string
  events: EntryEvent[]
}

export interface Day {
  date: string
  happened: Happened[]
  due: Entry[]
  returning: { at: string; entry: Entry }[]
}

export interface Month {
  month: string
  /** Days with something on them: how many rows happened (edits folded), who was active, and
   * whether an open task is due or a snooze ends. */
  days: Record<string, { happened: number; actors: Author[]; ahead: boolean }>
}

/** How an agent's entries landed over the last 30 days. Mine only; agents never see it. */
export interface Scorecard {
  since: string
  filed: number
  opened: number
  dismissed_unopened: number
  urgent: number
  urgent_dismissed_unopened: number
  edits: number
  reverted: number
}

export interface Label {
  id: number
  name: string
  count: number
}

export interface Home {
  date: string
  feed: Entry[]
  tasks: Entry[]
  upcoming: Entry[]
  agents: Agent[]
}

export interface Token {
  kind: 'task' | 'attention' | 'label' | 'due' | 'remind' | 'later'
  text: string
}

export interface Parsed {
  kind: Kind
  title: string
  labels: string[]
  due_on: string | null
  remind_at: string | null
  later: boolean
  attention: Level
  tokens: Token[]
}

export interface DayHours {
  morning_hour: number
  evening_hour: number
}

export type Me =
  | ({ kind: 'owner'; timezone: string; last_backup_at: string | null } & DayHours)
  | { kind: 'agent'; id: number; name: string; color: string; description?: string; scope?: AgentScope }

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

async function request<T>(method: string, path: string, key: string, body?: unknown): Promise<T> {
  let res: Response
  try {
    res = await fetch(`/api/v1${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${key}`,
        'X-Sidenote-Client': clientId,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new ApiError(0, "Can't reach Sidenote. Check your connection.")
  }
  if (!res.ok) {
    const payload = (await res.json().catch(() => null)) as { error?: { message?: string } } | null
    throw new ApiError(res.status, payload?.error?.message ?? res.statusText)
  }
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

/** Calls the API with the owner key. A 401 means the key was replaced, so the browser
 * forgets it and the app returns to the key screen. */
async function apiRequest<T>(method: string, path: string, body?: unknown): Promise<T> {
  const key = ownerKey()
  if (!key) throw new ApiError(401, 'Signed out')
  try {
    return await request<T>(method, path, key, body)
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) forgetKey()
    throw e
  }
}

export const api = Object.assign(apiRequest, {
  deviceKeys: {
    list: async () => (await apiRequest<{ device_keys: DeviceKey[] }>('GET', '/device-keys')).device_keys,
    create: (name: string) => apiRequest<{ key: DeviceKey; token: string }>('POST', '/device-keys', { name }),
    revoke: (id: number) => apiRequest<void>('DELETE', `/device-keys/${id}`),
  },
  exportJson: () => apiRequest<unknown>('GET', '/export'),
  labels: {
    delete: (id: number) => apiRequest<void>('DELETE', `/labels/${id}`),
  },
  context: {
    get: (archived = false) =>
      apiRequest<{ items: ContextItem[]; updated_at: string | null; observations: Observation[] }>(
        'GET',
        `/context${archived ? '?archived=true' : ''}`,
      ),
  },
})

/** Checks a key before it is saved. */
export function checkKey(key: string) {
  return request<Me>('GET', '/me', key)
}

export function getEntry(id: number, opts?: { includeDeleted?: boolean }) {
  return api<EntryDetail>('GET', `/entries/${id}${opts?.includeDeleted ? '?include_deleted=true' : ''}`)
}

export interface SearchQueryParams {
  q?: string
  kind?: Kind
  label?: string
  author?: string
  scope?: SearchScope
  from?: string
  to?: string
  cursor?: number
  limit?: number
  deleted?: boolean
}

export function searchEntries(params: SearchQueryParams) {
  const query = new URLSearchParams()
  if (params.q) query.set('q', params.q)
  if (params.kind) query.set('kind', params.kind)
  if (params.label) query.set('label', params.label)
  if (params.author) query.set('author', params.author)
  if (params.scope && params.scope !== 'all') query.set('scope', params.scope)
  if (params.from) query.set('from', params.from)
  if (params.to) query.set('to', params.to)
  if (params.cursor !== undefined) query.set('cursor', String(params.cursor))
  if (params.limit !== undefined) query.set('limit', String(params.limit))
  if (params.deleted) query.set('deleted', 'true')
  const qs = query.toString()
  return api<SearchPage>('GET', qs ? `/search?${qs}` : '/search')
}

export async function uploadAttachment(file: File): Promise<Attachment> {
  const key = ownerKey()
  if (!key) throw new ApiError(401, 'Signed out')
  // HTTP headers require ISO-8859-1; replace non-ASCII characters in the filename hint.
  const safeName = file.name.replace(/[^\x20-\x7E]/g, '_').trim()
  let res: Response
  try {
    res = await fetch('/api/v1/attachments', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'X-Sidenote-Client': clientId,
        'Content-Type': file.type || 'application/octet-stream',
        ...(safeName ? { 'X-Filename': safeName } : {}),
      },
      body: file,
    })
  } catch {
    throw new ApiError(0, "Can't reach Sidenote. Check your connection.")
  }
  if (!res.ok) {
    if (res.status === 401) forgetKey()
    const payload = (await res.json().catch(() => null)) as { error?: { message?: string } } | null
    throw new ApiError(res.status, payload?.error?.message ?? res.statusText)
  }
  return (await res.json()) as Attachment
}

/** Context: what I'm thinking, kept for my agents. Mirrors src/context.rs. */
export type ContextSection = 'now' | 'goal' | 'project' | 'person' | 'radar' | 'direction' | 'preference'

export interface AgentRef {
  id: number
  name: string
  color: string
}

export interface ContextItem {
  id: number
  section: ContextSection
  title: string
  body: string
  /** Health for projects, kind for radar and direction. */
  status: string | null
  label: string | null
  /** "Until" for Now, the target for a goal. */
  due_on: string | null
  /** Set on a preference that applies to one agent only. */
  agent: AgentRef | null
  position: number
  reviewed_at: string
  created_at: string
  updated_at: string
  archived_at: string | null
  stale: boolean
  lapsed: boolean
}

export interface ContextRevision {
  id: number
  item_id: number
  action: 'created' | 'edited' | 'reviewed' | 'archived' | 'unarchived' | 'reverted'
  section: ContextSection
  title: string
  body: string
  status: string | null
  label: string | null
  due_on: string | null
  agent: AgentRef | null
  at: string
}

export interface ContextInput {
  section: ContextSection
  title: string
  body: string
  status: string | null
  label: string | null
  due_on: string | null
  agent_id: number | null
}

export type Verdict = 'confirmed' | 'corrected' | 'dismissed' | 'adopted'

/** What an agent noticed about my work. Mirrors src/observations.rs. */
export interface Observation {
  id: number
  agent: AgentRef
  key: string
  section: ContextSection
  title: string
  body: string
  body_html: string
  about_item_id: number | null
  seen_count: number
  last_seen_at: string
  verdict: Verdict | null
  verdict_note: string | null
  verdict_at: string | null
  adopted_item_id: number | null
  created_at: string
  updated_at: string
  faded: boolean
}
