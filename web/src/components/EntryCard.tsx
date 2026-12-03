// A card in the feed. One that's asking carries a band ("Needs you" in amber, "Urgent" in
// red) and its actions; every other card is plain. Cards never move: a dismissed, done or
// snoozed card stays where it was, quiet, and says so.

import { Link } from '@tanstack/react-router'
import { useState } from 'react'

import type { Entry } from '../lib/api'
import { useAttention } from '../lib/actions'
import { authorColor, authorName, due, isUnread, localDay, relativeDay, snippet, time, when } from '../lib/format'
import { Check, Clock } from './Icons'
import { SnoozeMenu } from './SnoozeMenu'

function status(e: Entry, today: string) {
  if (e.kind === 'task' && e.done_at) return 'done'
  if (e.snoozed_until && !e.asking) return `snoozed until ${when(e.snoozed_until)}`
  if (e.dismissed_at) return 'dismissed'
  // Surfaced today but written earlier: a snooze ended, or it was raised again.
  if (localDay(new Date(e.created_at)) !== today) return `from ${relativeDay(new Date(e.created_at))}`
  return null
}

export function EntryCard({ entry, today }: { entry: Entry; today: string }) {
  const [snoozing, setSnoozing] = useState(false)
  const attention = useAttention()
  const urgent = entry.asking && entry.attention === 'urgent'
  const unread = isUnread(entry)
  const text = snippet(entry.body)
  const state = status(entry, today)
  const hint = entry.kind === 'task' && entry.due_on ? `due ${due(entry.due_on).label.toLowerCase()}` : null

  return (
    <article
      id={`entry-${entry.id}`}
      className="card"
      data-asking={entry.asking ? (urgent ? 'urgent' : 'normal') : undefined}
      data-quiet={!entry.asking && (entry.dismissed_at || entry.done_at || entry.snoozed_until) ? true : undefined}
    >
      {entry.asking && (
        <div className="card-band">
          <span className="card-band-mark" aria-hidden="true">!</span>
          <span className="card-band-label">{urgent ? 'Urgent' : 'Needs you'}</span>
          {hint && <span className="card-band-hint">{hint}</span>}
        </div>
      )}
      <Link to="/entries/$id" params={{ id: String(entry.id) }} className="card-body">
        <span className="meta">
          <span className="dot" style={{ background: authorColor(entry.author) }} aria-hidden="true" />
          <span>{authorName(entry.author)}</span>
          <span className="meta-quiet">· {time(entry.surfaced_at)}</span>
          {entry.kind === 'task' && <span className="meta-quiet">· task</span>}
          {entry.labels.map((l) => (
            <span key={l} className="meta-quiet">#{l}</span>
          ))}
          <span className="meta-spacer" />
          {state && <span className="meta-quiet">{state}</span>}
          {entry.edited_since_read && <span className="meta-quiet">edited since you read</span>}
          {unread && <span className="unread-dot" aria-label="Unread" />}
        </span>
        <span className="card-title" data-unread={unread || undefined} data-kind={entry.kind}>
          {entry.title}
        </span>
        {text && <span className="card-snippet">{text}</span>}
      </Link>
      {entry.asking && (
        <div className="card-actions">
          {entry.kind === 'task' && (
            <button type="button" className="pill" onClick={() => attention.setDone(entry, true)}>
              <Check /> Done
            </button>
          )}
          <button type="button" className="pill" aria-expanded={snoozing} onClick={() => setSnoozing(!snoozing)}>
            <Clock /> Snooze
          </button>
          <button type="button" className="pill pill-quiet" onClick={() => attention.dismiss(entry)}>
            Dismiss
          </button>
        </div>
      )}
      {snoozing && (
        <SnoozeMenu
          onClose={() => setSnoozing(false)}
          onPick={(until) => {
            setSnoozing(false)
            attention.snooze(entry, until)
          }}
        />
      )}
    </article>
  )
}
