import { useQueryClient } from '@tanstack/react-query'
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'

import type { ItemDetail, Status, Today } from '../lib/api'
import { formatDate, hostOf, TYPE_LABEL } from '../lib/format'
import { useKeys } from '../lib/keyboard'
import { keys, triageOrder, useAddNote, useItem, useSetStatus } from '../lib/queries'
import { useSpaces } from '../lib/spaces'
import { Prose } from '../components/Prose'

export const Route = createFileRoute('/items/$id')({ component: ItemScreen })

function ItemScreen() {
  const id = Number(Route.useParams().id)
  const { data: item, isPending, error } = useItem(id)
  const navigate = useNavigate()
  const setStatus = useSetStatus()
  const noteRef = useRef<HTMLTextAreaElement>(null)

  // Neighbours come from the Today list you came from, so j and k follow your triage order.
  const space = useSpaces().active?.name ?? ''
  const today = useQueryClient().getQueryData<Today>(keys.today(space))
  const order = triageOrder(today)
  const index = order.findIndex((i) => i.id === id)
  const prev = index > 0 ? order[index - 1] : undefined
  const next = index >= 0 ? order[index + 1] : undefined

  useEffect(() => window.scrollTo(0, 0), [id])

  const go = (target?: { id: number }) => target && navigate({ to: '/items/$id', params: { id: String(target.id) } })
  const set = (status: Status) => item && setStatus.mutate({ id: item.id, status })

  useKeys({
    j: () => go(next),
    k: () => go(prev),
    u: () => navigate({ to: '/' }),
    Escape: () => navigate({ to: '/' }),
    r: () => item && set(item.status === 'new' ? 'read' : 'new'),
    d: () => item && set(item.status === 'done' ? 'read' : 'done'),
    o: () => item?.link && window.open(item.link, '_blank', 'noopener,noreferrer'),
    n: () => noteRef.current?.focus(),
  })

  if (isPending) return <main className="page" aria-busy="true" />
  if (error) {
    return (
      <main className="page">
        <p className="quiet">{error.message === 'not found' ? "This item doesn't exist in this space." : error.message}</p>
        <Link to="/">Back to Today</Link>
      </main>
    )
  }

  return (
    <main className="page reader">
      <nav className="reader-nav" aria-label="Item">
        <Link to="/" className="reader-back">← Today</Link>
        {index >= 0 && (
          <span className="reader-position">
            {index + 1} of {order.length}
          </span>
        )}
      </nav>

      <article className="reader-article">
        <header className="reader-header">
          <p className="reader-meta">
            <span>{TYPE_LABEL[item.type]}</span>
            <span>{item.source}</span>
            <span>{formatDate(item.date)}</span>
          </p>
          <h1 className="reader-title">{item.title}</h1>
          <Actions item={item} onSet={set} />
        </header>

        {item.body.trim() ? (
          <Prose html={item.body_html} />
        ) : (
          <p className="quiet">No body.</p>
        )}
      </article>

      <Notes item={item} textareaRef={noteRef} />
    </main>
  )
}

function Actions({ item, onSet }: { item: ItemDetail; onSet: (s: Status) => void }) {
  return (
    <div className="reader-actions">
      {item.needs_action && item.status !== 'done' && <span className="badge-action">Needs you</span>}
      <span className="reader-status" data-status={item.status}>
        {item.status === 'new' ? 'New' : item.status === 'read' ? 'Read' : 'Done'}
      </span>
      <span className="reader-actions-spacer" />
      {item.status === 'new' && (
        <button type="button" className="button" onClick={() => onSet('read')}>
          Mark read <kbd>r</kbd>
        </button>
      )}
      <button type="button" className="button" onClick={() => onSet(item.status === 'done' ? 'read' : 'done')}>
        {item.status === 'done' ? 'Not done' : 'Done'} <kbd>d</kbd>
      </button>
      {item.link && (
        <a className="button" href={item.link} target="_blank" rel="noopener noreferrer">
          {hostOf(item.link)} ↗ <kbd>o</kbd>
        </a>
      )}
    </div>
  )
}

function Notes({ item, textareaRef }: { item: ItemDetail; textareaRef: React.RefObject<HTMLTextAreaElement | null> }) {
  const [draft, setDraft] = useState('')
  const addNote = useAddNote(item.id)
  const notes = item.notes ?? []

  function save() {
    const body = draft.trim()
    if (!body) return
    addNote.mutate(body, { onSuccess: () => setDraft('') })
  }

  return (
    <section className="notes" aria-labelledby="notes-title">
      <h2 id="notes-title" className="section-title">Your notes</h2>
      {notes.map((note) => (
        <div key={note.id} className="note">
          <Prose html={note.body_html} className="prose-note" />
          <p className="note-date">{formatDate(note.created_at)}</p>
        </div>
      ))}
      <div className="note-compose">
        <textarea
          ref={textareaRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault()
              save()
            }
            if (e.key === 'Escape') e.currentTarget.blur()
          }}
          placeholder="Write a note…"
          rows={3}
        />
        <div className="note-compose-actions">
          {addNote.error && <span className="field-error">{addNote.error.message}</span>}
          <button type="button" className="button" onClick={save} disabled={!draft.trim() || addNote.isPending}>
            Save note <kbd>⌘↵</kbd>
          </button>
        </div>
      </div>
    </section>
  )
}
