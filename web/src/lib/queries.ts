import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData, type QueryClient } from '@tanstack/react-query'

import { api, getEntry, searchEntries, type Agent, type AgentScope, type ContextInput, type ContextItem, type ContextRevision, type Observation, type Verdict, type Day, type Entry, type EntryDetail, type EntryEvent, type EventDetail, type Home, type Kind, type Label, type Me, type DayHours, type CheckResult, type Delivery, type Destination, type DestinationFilter, type Month, type Parsed, type Rendered, type Scorecard, type SearchPage, type SearchScope } from './api'
import type { ApiMetrics, ApiScreenTime, ApiThread, ApiVisits } from './activity'
import { localDay } from './format'
import { readBreakMode } from './breakMode'

export const keys = {
  home: ['home'] as const,
  entry: (id: number) => ['entry', id] as const,
  history: (id: number) => ['history', id] as const,
  agents: ['agents'] as const,
  destinations: ['destinations'] as const,
  day: (date: string) => ['day', date] as const,
  days: ['day'] as const,
  month: (month: string) => ['month', month] as const,
  months: ['month'] as const,
  search: (q: SearchParams) => ['search', q] as const,
  labels: ['labels'] as const,
  me: ['me'] as const,
  deviceKeys: ['device-keys'] as const,
  context: ['context'] as const,
  contextHistory: (id: number) => ['context', 'history', id] as const,
  contextPreview: (agent: number | null) => ['context', 'preview', agent] as const,
  attention: ['attention'] as const,
}

export const DEFAULT_HOURS: DayHours = { morning_hour: 8, evening_hour: 18 }

export const useMe = () => useQuery({ queryKey: keys.me, queryFn: () => api<Me>('GET', '/me'), staleTime: 5 * 60_000 })

/** My morning and evening hours: when snooze presets land and when a due entry starts asking. */
export function useDayHours(): DayHours {
  const { data } = useMe()
  return data?.kind === 'owner' ? { morning_hour: data.morning_hour, evening_hour: data.evening_hour } : DEFAULT_HOURS
}

export function useSetDayHours() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (hours: Partial<DayHours>) => api<void>('PATCH', '/settings', hours),
    onSuccess: () => {
      client.invalidateQueries({ queryKey: keys.me })
      client.invalidateQueries({ queryKey: keys.home })
      client.invalidateQueries({ queryKey: ['entry'] })
    },
  })
}

export const useDeviceKeys = (enabled = true) =>
  useQuery({
    queryKey: keys.deviceKeys,
    queryFn: () => api.deviceKeys.list(),
    enabled,
  })

export function useDeviceKeyAction() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (a: { kind: 'create'; name: string } | { kind: 'revoke'; id: number }) =>
      a.kind === 'create' ? api.deviceKeys.create(a.name) : (await api.deviceKeys.revoke(a.id), null),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.deviceKeys }),
  })
}

export interface SearchParams {
  q?: string
  kind?: Kind
  label?: string
  author?: string
  scope?: SearchScope
  from?: string
  to?: string
  /** The trash: deleted entries. */
  deleted?: boolean
}

export const useDay = (date: string, label?: string) =>
  useQuery({ queryKey: [...keys.day(date), label ?? null], queryFn: () => api<Day>('GET', `/days/${date}${labelQuery(label)}`) })

export const useMonth = (month: string, label?: string) =>
  useQuery({
    queryKey: [...keys.month(month), label ?? null],
    queryFn: () => api<Month>('GET', `/calendar?month=${month}${labelQuery(label, '&')}`),
  })

function filterBreakSearch(list: Entry[], params: SearchParams): Entry[] {
  const q = params.q?.trim().toLowerCase()
  const scope = params.deleted ? 'deleted' : (params.scope ?? 'all')
  return list.filter((e) => {
    if (params.kind && e.kind !== params.kind) return false
    if (params.label && !e.labels.includes(params.label)) return false
    if (params.author) {
      const who = e.author.kind === 'agent' ? e.author.name : e.author.kind
      if (who !== params.author) return false
    }
    if (scope === 'asking' && !e.asking) return false
    if (scope === 'open' && !(e.kind === 'task' && !e.done_at)) return false
    if (scope === 'later' && !e.later_at) return false
    if (scope === 'unread' && e.read_at) return false
    if (scope === 'deleted' && !e.deleted_at) return false
    if (q && !`${e.title} ${e.summary} ${e.body}`.toLowerCase().includes(q)) return false
    return true
  })
}

export const useSearch = (params: SearchParams) => {
  const mode = readBreakMode()
  return useQuery({
    queryKey: [...keys.search(params), mode ?? null],
    queryFn: async () => {
      if (import.meta.env.DEV && mode && mode !== 'demo') {
        const { getBreakFixture } = await import('./breakFixtures')
        return filterBreakSearch(getBreakFixture(mode).home.feed, params)
      }
      return (await searchEntries(params)).entries
    },
    // Keep the last results on screen while the next query loads, so typing doesn't flash.
    placeholderData: (previous) => previous,
  })
}

export const useSearchPages = (params: SearchParams) => {
  const mode = readBreakMode()
  return useInfiniteQuery({
    queryKey: [...keys.search(params), 'pages', mode ?? null],
    initialPageParam: undefined as number | undefined,
    queryFn: async ({ pageParam }): Promise<SearchPage> => {
      if (import.meta.env.DEV && mode && mode !== 'demo') {
        const { getBreakFixture } = await import('./breakFixtures')
        return { entries: filterBreakSearch(getBreakFixture(mode).home.feed, params), next_cursor: null }
      }
      return searchEntries({ ...params, cursor: pageParam })
    },
    getNextPageParam: (lastPage) => lastPage.next_cursor ?? undefined,
    placeholderData: (previous) => previous,
  })
}

export const useLabels = () => {
  const mode = readBreakMode()
  return useQuery({
    queryKey: [...keys.labels, mode ?? null],
    queryFn: async () => {
      if (import.meta.env.DEV && mode && mode !== 'demo') {
        const { getBreakFixture } = await import('./breakFixtures')
        return getBreakFixture(mode).labels
      }
      return (await api<{ labels: Label[] }>('GET', '/labels')).labels
    },
  })
}

/** Renaming, merging or deleting a label changes how entries everywhere read, so everything refetches. */
export function useLabelAction() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (
      a:
        | { kind: 'rename'; id: number; name: string }
        | { kind: 'merge'; id: number; into: number }
        | { kind: 'delete'; id: number },
    ): Promise<Label | null> => {
      if (a.kind === 'rename') return api<Label>('PATCH', `/labels/${a.id}`, { name: a.name })
      if (a.kind === 'merge') return api<Label>('POST', `/labels/${a.id}/merge`, { into: a.into })
      await api.labels.delete(a.id)
      return null
    },
    onSuccess: () => client.invalidateQueries(),
  })
}

/** `?label=work` on a path, or nothing. */
const labelQuery = (label?: string, join = '?') => (label ? `${join}label=${encodeURIComponent(label)}` : '')

/** Home, or only what carries `label`. Unfiltered Home also drives the urgent modal. */
export const useHome = (label?: string) => {
  const mode = readBreakMode()
  return useQuery({
    queryKey: [...keys.home, label ?? null, mode ?? null],
    queryFn: async () => {
      if (import.meta.env.DEV && mode && mode !== 'demo') {
        const { getBreakFixture } = await import('./breakFixtures')
        const { home } = getBreakFixture(mode)
        if (!label) return home
        return {
          ...home,
          feed: home.feed.filter((e) => e.labels.includes(label)),
          tasks: home.tasks.filter((t) => t.labels.includes(label)),
        }
      }
      return api<Home>('GET', `/home${labelQuery(label)}`)
    },
  })
}

export const useEntry = (id: number, opts?: { includeDeleted?: boolean }) => {
  const mode = readBreakMode()
  return useQuery({
    queryKey: [...keys.entry(id), opts?.includeDeleted ? 'deleted' : 'live', mode ?? null],
    queryFn: async () => {
      if (import.meta.env.DEV && mode && mode !== 'demo') {
        const { getEntryBreakFixture } = await import('./breakFixtures')
        return getEntryBreakFixture(mode).entry
      }
      return getEntry(id, opts)
    },
  })
}

export const useHistory = (id: number) => {
  const mode = readBreakMode()
  return useQuery({
    queryKey: [...keys.history(id), mode ?? null],
    queryFn: async () => {
      if (import.meta.env.DEV && mode && mode !== 'demo') {
        const { getEntryBreakFixture } = await import('./breakFixtures')
        return getEntryBreakFixture(mode).events
      }
      return (await api<{ events: EntryEvent[] }>('GET', `/entries/${id}/history`)).events
    },
  })
}

export const useEvent = (id: number | null) =>
  useQuery({
    queryKey: ['event', id],
    queryFn: () => api<EventDetail>('GET', `/events/${id}`),
    enabled: id !== null,
    staleTime: Infinity,
  })

/** I've looked at what changed: the entry stops showing it until the next change. */
export function useChangesSeen(id: number) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => api<Entry>('POST', `/entries/${id}/changes-seen`),
    onSuccess: (entry) => {
      client.setQueriesData<EntryDetail>({ queryKey: keys.entry(id) }, (old) =>
        old ? { ...old, ...entry, unseen_changes: null } : old,
      )
    },
  })
}

export const useAgents = () => {
  const mode = readBreakMode()
  return useQuery({
    queryKey: [...keys.agents, mode ?? null],
    queryFn: async () => {
      if (import.meta.env.DEV && mode && mode !== 'demo') {
        const { getBreakFixture } = await import('./breakFixtures')
        return getBreakFixture(mode).home.agents
      }
      return (await api<{ agents: Agent[] }>('GET', '/agents')).agents
    },
  })
}

/** Puts a changed entry everywhere it's shown, in place, so nothing moves under you. The
 * next visit or focus refetches and settles the order. */
export function applyEntry(client: QueryClient, entry: Entry) {
  const swap = (list: Entry[]) => list.map((e) => (e.id === entry.id ? { ...e, ...entry } : e))
  // A task in Later isn't part of Home, so it goes at once.
  const onHome = (list: Entry[]) => (entry.later_at ? list.filter((e) => e.id !== entry.id) : swap(list))
  client.setQueriesData<Home>({ queryKey: keys.home }, (old) =>
    old ? { ...old, feed: onHome(old.feed), tasks: onHome(old.tasks), upcoming: onHome(old.upcoming) } : old,
  )
  client.setQueriesData<EntryDetail>({ queryKey: keys.entry(entry.id) }, (old) => (old ? { ...old, ...entry } : old))
  if (entry.parent_id) {
    client.setQueriesData<EntryDetail>({ queryKey: keys.entry(entry.parent_id) }, (old) =>
      old ? { ...old, notes: old.notes.map((n) => (n.id === entry.id ? { ...n, ...entry } : n)) } : old,
    )
  }
  client.invalidateQueries({ queryKey: keys.home, refetchType: 'none' })
  client.invalidateQueries({ queryKey: keys.history(entry.id) })
  // Days and the month grid are derived from history and due dates: refetch the ones on
  // screen (completing a task on Days must tick it), the rest when next shown.
  client.invalidateQueries({ queryKey: keys.days })
  client.invalidateQueries({ queryKey: keys.months })
  client.setQueriesData<Entry[] | InfiniteData<SearchPage>>({ queryKey: ['search'] }, (old) => {
    if (!old) return old
    if (Array.isArray(old)) return swap(old)
    if ('pages' in old && Array.isArray(old.pages)) {
      return { ...old, pages: old.pages.map((p) => ({ ...p, entries: swap(p.entries) })) }
    }
    return old
  })
  // A scope such as Later may have gained or lost this entry: refetch when next opened.
  client.invalidateQueries({ queryKey: ['search'], refetchType: 'none' })
}

export type EntryAction =
  | { kind: 'read' | 'unread' | 'dismiss' | 'restore'; id: number }
  | { kind: 'snooze'; id: number; until: string }
  | { kind: 'patch'; id: number; patch: Record<string, unknown> }
  | { kind: 'revert'; id: number; eventId: number }

function run(action: EntryAction): Promise<Entry> {
  switch (action.kind) {
    case 'patch':
      return api<Entry>('PATCH', `/entries/${action.id}`, action.patch)
    case 'snooze':
      return api<Entry>('POST', `/entries/${action.id}/snooze`, { until: action.until })
    case 'revert':
      return api<Entry>('POST', `/events/${action.eventId}/revert`)
    default:
      return api<Entry>('POST', `/entries/${action.id}/${action.kind}`)
  }
}

export function useEntryAction() {
  const client = useQueryClient()
  return useMutation({ mutationFn: run, onSuccess: (entry) => applyEntry(client, entry) })
}

/** Undoes my last `action` on an entry, or my last change of any kind, by reverting the event it recorded. */
export async function undoLast(client: QueryClient, entryId: number, action?: EntryEvent['action']) {
  const { events } = await api<{ events: EntryEvent[] }>('GET', `/entries/${entryId}/history`)
  const last = [...events].reverse().find((e) => (!action || e.action === action) && e.actor.kind === 'owner')
  if (!last) return
  applyEntry(client, await api<Entry>('POST', `/events/${last.id}/revert`))
}

export function useDelete() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => api<void>('DELETE', `/entries/${id}`),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.home }),
  })
}

export function useCapture() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ text, label }: { text: string; label?: string }) =>
      api<Entry>('POST', '/capture', { text, labels: label ? [label] : [] }),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.home }),
  })
}

export const previewCapture = (text: string) => api<Parsed>('POST', '/capture', { text, dry_run: true })

export function useAddNote(parentId: number) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: string) => api<Rendered>('POST', `/entries/${parentId}/notes`, { body }),
    onSuccess: (note) =>
      client.setQueriesData<EntryDetail>({ queryKey: keys.entry(parentId) }, (old) => (old ? { ...old, notes: [...old.notes, note] } : old)),
  })
}

/** Editing, deleting or restoring one of my margin notes; the entry refetches so the note renders. */
export function useNoteAction(parentId: number) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (a: { kind: 'edit'; id: number; body: string } | { kind: 'delete' | 'restore'; id: number }): Promise<unknown> =>
      a.kind === 'edit'
        ? api<Entry>('PATCH', `/entries/${a.id}`, { body: a.body })
        : a.kind === 'delete'
          ? api<void>('DELETE', `/entries/${a.id}`)
          : api<Entry>('POST', `/entries/${a.id}/restore`),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.entry(parentId) }),
  })
}

/** A token is shown once, with the prompt that sets an agent up with it. */
export interface NewToken {
  token: string
  instructions: string
}

export function useAgentAction() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (
      a:
        | { kind: 'create'; name: string; color?: string; description?: string; scope?: AgentScope; expected_interval_minutes?: number | null }
        | { kind: 'patch'; id: number; name?: string; color?: string; description?: string; scope?: AgentScope; expected_interval_minutes?: number | null }
        | { kind: 'rotate' | 'revoke'; id: number },
    ): Promise<NewToken | null> => {
      if (a.kind === 'create') {
        const { kind: _, ...body } = a
        return api<NewToken>('POST', '/agents', body)
      }
      if (a.kind === 'patch') {
        const { kind: _, id, ...body } = a
        await api<Agent>('PATCH', `/agents/${id}`, body)
        return null
      }
      if (a.kind === 'rotate') return api<NewToken>('POST', `/agents/${a.id}/rotate`)
      await api<void>('DELETE', `/agents/${a.id}`)
      return null
    },
    onSuccess: () => {
      client.invalidateQueries({ queryKey: keys.agents })
      client.invalidateQueries({ queryKey: keys.home })
    },
  })
}

export const useScorecard = (agentId: number) =>
  useQuery({
    queryKey: [...keys.agents, 'scorecard', agentId],
    queryFn: () => api<Scorecard>('GET', `/agents/${agentId}/scorecard`),
  })

export const useDestinations = () =>
  useQuery({
    queryKey: [...keys.destinations, 'list'],
    queryFn: async () => (await api<{ destinations: Destination[] }>('GET', '/destinations')).destinations,
  })

export const useDeliveries = (id: number) =>
  useQuery({
    queryKey: [...keys.destinations, 'deliveries', id],
    queryFn: async () => (await api<{ deliveries: Delivery[] }>('GET', `/destinations/${id}/deliveries`)).deliveries,
  })

export interface NewPrinter {
  name: string
  address: string
  token: string
  filters: DestinationFilter[]
}

export type DestinationPatch = Partial<NewPrinter> & { enabled?: boolean }

export function useDestinationAction() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (
      a: { kind: 'create'; input: NewPrinter } | { kind: 'patch'; id: number; patch: DestinationPatch } | { kind: 'remove'; id: number },
    ): Promise<Destination | null> => {
      if (a.kind === 'create') return api<Destination>('POST', '/destinations', { channel: 'printer', ...a.input })
      if (a.kind === 'patch') return api<Destination>('PATCH', `/destinations/${a.id}`, a.patch)
      await api<void>('DELETE', `/destinations/${a.id}`)
      return null
    },
    onSuccess: () => client.invalidateQueries({ queryKey: keys.destinations }),
  })
}

/** Checks a printer's connection, or sends a destination something harmless. */
export function useDestinationCheck() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, kind }: { id: number; kind: 'check' | 'test' }) => api<CheckResult>('POST', `/destinations/${id}/${kind}`),
    onSettled: () => client.invalidateQueries({ queryKey: keys.destinations }),
  })
}

export const useContextItems = (archived: boolean) =>
  useQuery({
    queryKey: [...keys.context, 'items', archived],
    queryFn: () => api.context.get(archived),
  })

export const useContextHistory = (id: number) =>
  useQuery({
    queryKey: keys.contextHistory(id),
    queryFn: async () => (await api<{ revisions: ContextRevision[] }>('GET', `/context/items/${id}/history`)).revisions,
  })

/** The markdown every agent (or one agent) reads, rendered. */
export const useContextPreview = (agent: number | null, enabled: boolean) =>
  useQuery({
    queryKey: keys.contextPreview(agent),
    enabled,
    queryFn: () => api<{ markdown: string; html: string }>('GET', `/context/preview${agent ? `?agent=${agent}` : ''}`),
  })

export type ContextAction =
  | { kind: 'create'; input: ContextInput }
  | { kind: 'patch'; id: number; patch: Partial<ContextInput> & { position?: number; archived?: boolean; reviewed?: boolean } }
  | { kind: 'restore'; revision: number }

/** Every Context change refetches the list, the open item's history and the preview. */
export function useContextAction() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (a: ContextAction) =>
      a.kind === 'create'
        ? api<ContextItem>('POST', '/context/items', a.input)
        : a.kind === 'patch'
          ? api<ContextItem>('PATCH', `/context/items/${a.id}`, a.patch)
          : api<ContextItem>('POST', `/context/revisions/${a.revision}/restore`),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.context }),
  })
}

/** My verdict on an observation. Adopting adds a Context line, so the whole page refetches. */
export function useVerdict() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (a: { id: number; verdict: Verdict | 'none'; note?: string }) =>
      api<Observation>('POST', `/observations/${a.id}/verdict`, {
        verdict: a.verdict,
        ...(a.note ? { note: a.note } : {}),
      }),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.context }),
  })
}

// ── Attention ───────────────────────────────────────────────────────────────────

/** How far back the Attention page reads, in days before today. */
export const ATTENTION_DAYS = 41

async function readActivity(from: string, to?: string) {
  const range = `from=${from}${to ? `&to=${to}` : ''}`
  const [visits, metrics] = await Promise.all([
    api<ApiVisits>('GET', `/activity/visits?${range}`),
    api<ApiMetrics>('GET', `/activity/metrics?${range}&group_by=day`),
  ])
  return { visits, metrics: metrics.groups }
}

/** The weeks before today change only when the Mac sends late events, so they're read
 * once and kept; today is read on its own and refetched as activity arrives. */
export function useAttention() {
  const today = localDay(new Date())
  const first = new Date()
  first.setDate(first.getDate() - ATTENTION_DAYS)
  const yesterday = new Date()
  yesterday.setDate(yesterday.getDate() - 1)
  const past = useQuery({
    queryKey: [...keys.attention, 'past', today],
    queryFn: () => readActivity(localDay(first), localDay(yesterday)),
    staleTime: 30 * 60_000,
  })
  const now = useQuery({ queryKey: [...keys.attention, 'today', today], queryFn: () => readActivity(today), staleTime: 30_000 })
  const threads = useQuery({
    queryKey: [...keys.attention, 'threads'],
    queryFn: () => api<{ threads: ApiThread[] }>('GET', '/activity/threads'),
    staleTime: 10 * 60_000,
  })
  return { past, now, threads }
}

/** Screen Time spans (Mac, iPhone, iPad apps and website domains) for one day. */
export function useScreenTime(date: string) {
  const isToday = date === localDay(new Date())
  return useQuery({
    queryKey: [...keys.attention, 'screen-time', date],
    queryFn: () => api<ApiScreenTime>('GET', `/activity/screen-time?from=${date}&to=${date}`),
    staleTime: isToday ? 60_000 : 30 * 60_000,
  })
}
