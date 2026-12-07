// The attention actions, each with an Undo toast instead of a confirmation.

import { useQueryClient } from '@tanstack/react-query'

import { useToast } from '../components/Toast'
import type { Entry } from './api'
import { due, when } from './format'
import { undoLast, useEntryAction } from './queries'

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
              undo: () => action.mutate({ kind: 'patch', id: entry.id, patch: { done: !done } }),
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
              undo: () => action.mutate({ kind: 'patch', id: entry.id, patch: { due_on: entry.due_on } }),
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
