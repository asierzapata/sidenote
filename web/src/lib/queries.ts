import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'

import { api, type Agent, type Entry, type EntryDetail, type EntryEvent, type Home, type Parsed, type Rendered } from './api'

export const keys = {
  home: ['home'] as const,
  entry: (id: number) => ['entry', id] as const,
  history: (id: number) => ['history', id] as const,
  agents: ['agents'] as const,
}

export const useHome = () => useQuery({ queryKey: keys.home, queryFn: () => api<Home>('GET', '/home') })

export const useEntry = (id: number) =>
  useQuery({ queryKey: keys.entry(id), queryFn: () => api<EntryDetail>('GET', `/entries/${id}`) })

export const useHistory = (id: number) =>
  useQuery({
    queryKey: keys.history(id),
    queryFn: async () => (await api<{ events: EntryEvent[] }>('GET', `/entries/${id}/history`)).events,
  })

export const useAgents = () =>
  useQuery({ queryKey: keys.agents, queryFn: async () => (await api<{ agents: Agent[] }>('GET', '/agents')).agents })

/** Puts a changed entry everywhere it's shown, in place, so nothing moves under you. The
 * next visit or focus refetches and settles the order. */
export function applyEntry(client: QueryClient, entry: Entry) {
  const swap = (list: Entry[]) => list.map((e) => (e.id === entry.id ? { ...e, ...entry } : e))
  client.setQueryData<Home>(keys.home, (old) =>
    old ? { ...old, feed: swap(old.feed), tasks: swap(old.tasks), upcoming: swap(old.upcoming) } : old,
  )
  client.setQueryData<EntryDetail>(keys.entry(entry.id), (old) => (old ? { ...old, ...entry } : old))
  if (entry.parent_id) {
    client.setQueryData<EntryDetail>(keys.entry(entry.parent_id), (old) =>
      old ? { ...old, notes: old.notes.map((n) => (n.id === entry.id ? { ...n, ...entry } : n)) } : old,
    )
  }
  client.invalidateQueries({ queryKey: keys.home, refetchType: 'none' })
  client.invalidateQueries({ queryKey: keys.history(entry.id) })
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

/** Undoes my last `action` on an entry by reverting the event it recorded. */
export async function undoLast(client: QueryClient, entryId: number, action: EntryEvent['action']) {
  const { events } = await api<{ events: EntryEvent[] }>('GET', `/entries/${entryId}/history`)
  const last = [...events].reverse().find((e) => e.action === action && e.actor.kind === 'owner')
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
    mutationFn: (text: string) => api<Entry>('POST', '/capture', { text }),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.home }),
  })
}

export const previewCapture = (text: string) => api<Parsed>('POST', '/capture', { text, dry_run: true })

export function useAddNote(parentId: number) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: string) => api<Rendered>('POST', `/entries/${parentId}/notes`, { body }),
    onSuccess: (note) =>
      client.setQueryData<EntryDetail>(keys.entry(parentId), (old) => (old ? { ...old, notes: [...old.notes, note] } : old)),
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
        | { kind: 'create'; name: string; color?: string; expected_interval_minutes?: number }
        | { kind: 'rotate' | 'revoke'; id: number },
    ): Promise<NewToken | null> => {
      if (a.kind === 'create') {
        const { kind: _, ...body } = a
        return api<NewToken>('POST', '/agents', body)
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
