// The attention actions, each with an Undo toast instead of a confirmation.

import { useQueryClient } from '@tanstack/react-query'

import { useToast } from '../components/Toast'
import type { Entry } from './api'
import { due, when } from './format'
import { keys, undoLast, useEntryAction } from './queries'

// Completing, dating or flagging a task takes it out of Later, so undoing any of those on a
// task that was there reverts the event instead of patching one field back.
export function useAttention() {
  const client = useQueryClient()
  const action = useEntryAction()
  const toast = useToast()
  const fail = (e: Error) => toast({ message: e.message })

  return {
    pending: action.isPending,
    setDone(entry: Entry, done: boolean) {
      action.mutate(
        { kind: 'patch', id: entry.id, patch: { done } },
        {
          onSuccess: () =>
            toast({
              message: done ? 'Done' : 'Reopened',
              undo: () =>
                entry.later_at
                  ? undoLast(client, entry.id, 'completed').catch(fail)
                  : action.mutate({ kind: 'patch', id: entry.id, patch: { done: !done } }),
            }),
          onError: fail,
        },
      )
    },
    setRead(entry: Entry, read: boolean) {
      action.mutate(
        { kind: read ? 'read' : 'unread', id: entry.id },
        {
          onSuccess: () =>
            toast({
              message: read ? 'Marked read' : 'Marked unread',
              undo: () => action.mutate({ kind: read ? 'unread' : 'read', id: entry.id }),
            }),
          onError: fail,
        },
      )
    },
    dismiss(entry: Entry) {
      action.mutate(
        { kind: 'dismiss', id: entry.id },
        {
          onSuccess: () =>
            toast({
              message: 'Dismissed. It stays in the feed.',
              undo: () => undoLast(client, entry.id, 'dismissed').catch(fail),
            }),
          onError: fail,
        },
      )
    },
    setDue(entry: Entry, day: string | null) {
      action.mutate(
        { kind: 'patch', id: entry.id, patch: { due_on: day } },
        {
          onSuccess: () =>
            toast({
              message: day ? `Due ${due(day).label}` : 'Due date removed',
              undo: () =>
                entry.later_at
                  ? undoLast(client, entry.id, 'edited').catch(fail)
                  : action.mutate({ kind: 'patch', id: entry.id, patch: { due_on: entry.due_on } }),
            }),
          onError: fail,
        },
      )
    },
    setLater(entry: Entry, later: boolean) {
      action.mutate(
        { kind: 'patch', id: entry.id, patch: { later } },
        {
          onSuccess: () =>
            toast({
              message: later ? 'Moved to Later' : 'Back in your tasks',
              undo: () =>
                undoLast(client, entry.id, 'edited')
                  .then(() => client.invalidateQueries({ queryKey: keys.home }))
                  .catch(fail),
            }),
          onError: fail,
        },
      )
    },
    snooze(entry: Entry, until: Date) {
      action.mutate(
        { kind: 'snooze', id: entry.id, until: until.toISOString() },
        {
          onSuccess: () =>
            toast({
              message: `Snoozed until ${when(until.toISOString())}`,
              undo: () => undoLast(client, entry.id, 'snoozed').catch(fail),
            }),
          onError: fail,
        },
      )
    },
  }
}
