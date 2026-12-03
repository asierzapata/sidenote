import { createFileRoute, Link, useNavigate, useRouter } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'

import { Back, Check, Clock, Pencil } from '../components/Icons'
import { Prose } from '../components/Prose'
import { SnoozeMenu } from '../components/SnoozeMenu'
import { useToast } from '../components/Toast'
import { api, type Entry, type EntryDetail, type EntryEvent } from '../lib/api'
import { useAttention } from '../lib/actions'
import { authorColor, authorName, due, time, when } from '../lib/format'
import { useKeys } from '../lib/keyboard'
import { applyEntry, keys, useAddNote, useDelete, useEntry, useEntryAction, useHistory } from '../lib/queries'

export const Route = createFileRoute('/entries/$id')({ component: EntryScreen })

function EntryScreen() {
  const id = Number(Route.useParams().id)
  const { data: entry, isPending, error } = useEntry(id)
  const router = useRouter()
  const navigate = useNavigate()
  const back = () => (window.history.length > 1 ? router.history.back() : navigate({ to: '/' }))

  useKeys({ Escape: back, u: back })
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [id])

  if (isPending) return <main className="page" aria-busy="true" />
  if (error) {
    return (
      <main className="page">
        <p className="quiet">{error.message === 'not found' ? "This entry doesn't exist, or it was deleted." : error.message}</p>
        <Link to="/">Back to Home</Link>
      </main>
    )
  }
  // Keyed by id so the "since you read" state is captured fresh for each entry.
  return <Reader key={entry.id} entry={entry} onBack={back} />
}

function Reader({ entry, onBack }: { entry: EntryDetail; onBack: () => void }) {
  const action = useEntryAction()
  // What I'd read before opening it. Opening marks it read, but the bar and the highlight
  // keep showing what changed since then.
  const [before] = useState(() => ({ readAt: entry.read_at, edited: entry.edited_since_read }))
  const [showChanges, setShowChanges] = useState(false)

  useEffect(() => {
    const unreadAgentEntry = entry.author.kind !== 'owner' && (!entry.read_at || entry.edited_since_read)
    if (unreadAgentEntry) action.mutate({ kind: 'read', id: entry.id })
    // Once per open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry.id])

  return (
    <main className="page entry">
      <button type="button" className="ghost back" onClick={onBack}>
        <Back /> Back
      </button>
      <div className="entry-layout">
        <article className="entry-article">
          <p className="meta">
            <span className="dot" style={{ background: authorColor(entry.author) }} aria-hidden="true" />
            <span className="meta-strong">{authorName(entry.author)}</span>
            <span>· {when(entry.created_at)}</span>
            {entry.kind !== 'report' && <span className="meta-quiet">· {entry.kind}</span>}
            {entry.due_on && <span className="meta-quiet">· due {due(entry.due_on).label.toLowerCase()}</span>}
            {entry.labels.map((l) => (
              <span key={l} className="meta-quiet">#{l}</span>
            ))}
          </p>
          <h1 className="entry-title" data-done={entry.done_at ? true : undefined}>{entry.title}</h1>

          {before.edited && (
            <div className="edited-bar">
              <Pencil />
              <span>Edited since you read it.</span>
              <button type="button" className="link-button" onClick={() => setShowChanges(!showChanges)}>
                {showChanges ? 'Hide changes' : 'Show changes'}
              </button>
            </div>
          )}

          <Actions entry={entry} />

          {entry.body.trim() ? <Prose html={entry.body_html} /> : null}

          <History entry={entry} since={showChanges ? before.readAt : null} />
        </article>

        <Margin entry={entry} />
      </div>
    </main>
  )
}

function Actions({ entry }: { entry: EntryDetail }) {
  const attention = useAttention()
  const action = useEntryAction()
  const remove = useDelete()
  const client = useQueryClient()
  const toast = useToast()
  const navigate = useNavigate()
  const [snoozing, setSnoozing] = useState(false)
  const task = entry.kind === 'task'

  let state: string | null = null
  if (entry.asking) state = entry.attention === 'urgent' ? 'Urgent' : 'Needs you'
  else if (entry.snoozed_until) state = `Snoozed until ${when(entry.snoozed_until)}`
  else if (entry.dismissed_at) state = 'Dismissed'

  return (
    <div className="entry-actions">
      {state && <span className="state" data-level={entry.asking ? entry.attention : undefined}>{state}</span>}
      {task && (
        <button type="button" className="pill" onClick={() => attention.setDone(entry, !entry.done_at)}>
          <Check /> {entry.done_at ? 'Reopen' : 'Done'}
        </button>
      )}
      <span className="snooze-anchor">
        <button type="button" className="pill" aria-expanded={snoozing} onClick={() => setSnoozing(!snoozing)}>
          <Clock /> {entry.asking || entry.snoozed_until ? 'Snooze' : 'Remind me'}
        </button>
        {snoozing && (
          <SnoozeMenu
            onClose={() => setSnoozing(false)}
            onPick={(until) => {
              setSnoozing(false)
              attention.snooze(entry, until)
            }}
          />
        )}
      </span>
      {entry.asking && (
        <button type="button" className="pill pill-quiet" onClick={() => attention.dismiss(entry)}>
          Dismiss
        </button>
      )}
      <span className="meta-spacer" />
      {entry.author.kind !== 'owner' && entry.read_at && (
        <button
          type="button"
          className="pill pill-quiet"
          onClick={() => action.mutate({ kind: 'unread', id: entry.id }, { onSuccess: () => toast({ message: 'Marked unread' }) })}
        >
          Mark unread
        </button>
      )}
      <button
        type="button"
        className="pill pill-quiet pill-danger"
        onClick={() =>
          remove.mutate(entry.id, {
            onSuccess: () => {
              navigate({ to: '/' })
              toast({
                message: 'Deleted',
                undo: () =>
                  api<Entry>('POST', `/entries/${entry.id}/restore`).then((restored) => {
                    applyEntry(client, restored)
                    client.invalidateQueries({ queryKey: keys.home })
                  }),
              })
            },
            onError: (e) => toast({ message: e.message }),
          })
        }
      >
        Delete
      </button>
    </div>
  )
}

const FIELD_NAMES: Record<string, string> = {
  title: 'the title',
  body: 'the body',
  labels: 'the labels',
  due_on: 'the due date',
  kind: 'the kind',
  attention: 'its attention',
  owner_attention: 'your flag',
}

function describe(e: EntryEvent): string {
  const after = e.after ?? {}
  switch (e.action) {
    case 'created':
      return 'wrote this'
    case 'edited': {
      const fields = Object.keys(after).map((f) => FIELD_NAMES[f]).filter(Boolean)
      return fields.length ? `changed ${fields.join(', ')}` : 'edited this'
    }
    case 'completed':
      return 'completed it'
    case 'reopened':
      return 'reopened it'
    case 'raised': {
      const level = (after.attention ?? after.owner_attention) as string | undefined
      return level === 'urgent' ? 'raised it to urgent' : 'asked for your attention'
    }
    case 'dismissed':
      return 'dismissed it'
    case 'snoozed':
      return typeof after.snoozed_until === 'string' ? `snoozed it until ${when(after.snoozed_until)}` : 'snoozed it'
    case 'reverted':
      return 'reverted a change'
    case 'deleted':
      return 'deleted it'
    case 'restored':
      return 'restored it'
  }
}

const revertable = (e: EntryEvent) => !['created', 'deleted', 'restored'].includes(e.action)

function History({ entry, since }: { entry: EntryDetail; since: string | null }) {
  const { data: events } = useHistory(entry.id)
  const action = useEntryAction()
  const toast = useToast()
  if (!events) return null
  return (
    <section className="history" aria-labelledby="history-title">
      <h2 id="history-title" className="section-title">History</h2>
      <ol className="history-list">
        {events.map((e) => (
          <li
            key={e.id}
            className="history-row"
            data-new={since && e.actor.kind === 'agent' && e.at > since ? true : undefined}
          >
            <span className="history-time">{when(e.at)}</span>
            <span className="dot" style={{ background: authorColor(e.actor) }} aria-hidden="true" />
            <span className="history-text">
              <span className="meta-strong">{authorName(e.actor)}</span> {describe(e)}
              {since && e.actor.kind === 'agent' && e.at > since && e.before && <Diff before={e.before} after={e.after} />}
            </span>
            {revertable(e) && (
              <button
                type="button"
                className="ghost revert"
                onClick={() =>
                  action.mutate(
                    { kind: 'revert', id: entry.id, eventId: e.id },
                    { onSuccess: () => toast({ message: 'Reverted' }), onError: (err) => toast({ message: err.message }) },
                  )
                }
              >
                Revert
              </button>
            )}
          </li>
        ))}
      </ol>
    </section>
  )
}

/** The text fields an agent changed, before and after. */
function Diff({ before, after }: { before: Record<string, unknown>; after: Record<string, unknown> | null }) {
  const fields = ['title', 'body'].filter((f) => f in before)
  if (!fields.length) return null
  return (
    <span className="diff">
      {fields.map((f) => (
        <span key={f} className="diff-field">
          <del>{String(before[f] ?? '')}</del>
          <ins>{String(after?.[f] ?? '')}</ins>
        </span>
      ))}
    </span>
  )
}

function Margin({ entry }: { entry: EntryDetail }) {
  const [draft, setDraft] = useState('')
  const add = useAddNote(entry.id)
  const toast = useToast()
  const input = useRef<HTMLTextAreaElement>(null)
  useKeys({ n: () => input.current?.focus() })

  function save() {
    const body = draft.trim()
    if (!body) return
    add.mutate(body, { onSuccess: () => setDraft(''), onError: (e) => toast({ message: e.message }) })
  }

  return (
    <aside className="margin" aria-labelledby="margin-title">
      <h2 id="margin-title" className="eyebrow">Your margin</h2>
      {entry.notes.map((n) => (
        <div key={n.id} className="margin-note">
          <Prose html={n.body_html} className="prose-note" />
          <span className="margin-note-time">{time(n.created_at)}</span>
        </div>
      ))}
      <label htmlFor="margin-input" className="visually-hidden">Add a note in the margin</label>
      <textarea
        id="margin-input"
        ref={input}
        className="margin-input"
        rows={1}
        value={draft}
        placeholder="Add a note…"
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            save()
          }
          if (e.key === 'Escape') e.currentTarget.blur()
        }}
      />
      <p className="margin-help">Only you write here. Agents can read your notes, but never reply to them.</p>
    </aside>
  )
}
