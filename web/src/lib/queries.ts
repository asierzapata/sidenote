import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { api, type Item, type ItemDetail, type Note, type Status, type Today } from './api'
import { useSpaces } from './spaces'

function useSpaceName() {
  return useSpaces().active?.name ?? ''
}

export const keys = {
  today: (space: string) => ['today', space] as const,
  item: (space: string, id: number) => ['item', space, id] as const,
}

export function useToday() {
  const space = useSpaceName()
  return useQuery({ queryKey: keys.today(space), queryFn: () => api<Today>('GET', '/today') })
}

export function useItem(id: number) {
  const space = useSpaceName()
  return useQuery({ queryKey: keys.item(space, id), queryFn: () => api<ItemDetail>('GET', `/items/${id}`) })
}

/** The order j and k walk through: what needs action, then each source's new items. */
export function triageOrder(today: Today | undefined): Item[] {
  if (!today) return []
  return [...today.needs_action, ...today.new_by_source.flatMap((g) => g.items)]
}

export function useSetStatus() {
  const client = useQueryClient()
  const space = useSpaceName()
  return useMutation({
    mutationFn: ({ id, status }: { id: number; status: Status }) =>
      api<Item>('PATCH', `/items/${id}`, { status }),
    onSuccess: (item) => {
      client.setQueryData<ItemDetail>(keys.item(space, item.id), (old) => (old ? { ...old, ...item } : old))
      // Update the row where it is instead of removing it, so the list doesn't move under
      // you. The next visit to Today refetches and drops it.
      const patch = (items: Item[]) => items.map((i) => (i.id === item.id ? { ...i, ...item } : i))
      client.setQueryData<Today>(keys.today(space), (old) =>
        old
          ? {
              ...old,
              needs_action: patch(old.needs_action),
              new_by_source: old.new_by_source.map((g) => ({ ...g, items: patch(g.items) })),
            }
          : old,
      )
      client.invalidateQueries({ queryKey: keys.today(space), refetchType: 'none' })
    },
  })
}

export function useAddNote(itemId: number) {
  const client = useQueryClient()
  const space = useSpaceName()
  return useMutation({
    mutationFn: (body: string) => api<Note>('POST', '/notes', { body, item_id: itemId }),
    onSuccess: (note) => {
      client.setQueryData<ItemDetail>(keys.item(space, itemId), (old) =>
        old ? { ...old, notes: [...(old.notes ?? []), note] } : old,
      )
    },
  })
}
