// Differentiated paper archetypes in the feed:
// - report : elevated ivory cotton dispatch sheet with serif headline & read-time hint
// - note   : lighter recessed stationery slip (so quick personal jots feel effortless)
// - task   : crisp actionable card with inline checkbox
// Cards asking for attention carry a 3px letterpress left rule, tinted band, and inline actions.
// Cards never jump: dismissed, done, or snoozed items stay at their time, quietly recessed.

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
  if (localDay(new Date(e.created_at)) !== today) return `from ${relativeDay(new Date(e.created_at))}`
  return null
}

function readTime(body: string): string | null {
  const words = body.trim().split(/\s+/).filter(Boolean).length
  if (words < 70) return null
  return `${Math.max(1, Math.round(words / 220))} min read`
}

export function EntryCard({ entry, today }: { entry: Entry; today: string }) {
  const [snoozing, setSnoozing] = useState(false)
  const attention = useAttention()
  const urgent = entry.asking && entry.attention === 'urgent'
  const unread = isUnread(entry)
  const text = snippet(entry.body)
  const state = status(entry, today)
  const minutes = entry.kind === 'report' ? readTime(entry.body) : null
  const hint = entry.kind === 'task' && entry.due_on ? `due ${due(entry.due_on).label.toLowerCase()}` : null
  const quiet = !entry.asking && (entry.dismissed_at || entry.done_at || entry.snoozed_until)

  return (
    <article
      id={`entry-${entry.id}`}
      className="card"
      data-kind={entry.kind}
      data-author={entry.author.kind}
      data-asking={entry.asking ? (urgent ? 'urgent' : 'normal') : undefined}
      data-quiet={quiet ? true : undefined}
    >
      {entry.asking && (
        <div className="card-band">
          <span className="card-band-mark" aria-hidden="true">!</span>
          <span className="card-band-label">{urgent ? 'Urgent' : 'Needs you'}</span>
          {hint && <span className="card-band-hint">{hint}</span>}
        </div>
      )}

      <div className="card-main">
        {entry.kind === 'task' && (
          <button
            type="button"
            className="task-box card-check"
            data-done={entry.done_at ? true : undefined}
            aria-label={entry.done_at ? `Reopen ${entry.title}` : `Complete ${entry.title}`}
            aria-pressed={!!entry.done_at}
            onClick={() => attention.setDone(entry, !entry.done_at)}
          >
            {entry.done_at && <Check size={11} />}
          </button>
        )}

        <Link to="/entries/$id" params={{ id: String(entry.id) }} className="card-body">
          <span className="meta">
            <span className="dot" style={{ background: authorColor(entry.author) }} aria-hidden="true" />
            <span className="card-author">{authorName(entry.author)}</span>
            <span className="meta-quiet">· {time(entry.surfaced_at)}</span>
            {minutes && <span className="meta-quiet">· {minutes}</span>}
            {entry.kind === 'note' && entry.author.kind === 'owner' && <span className="meta-quiet">· note</span>}
            {entry.labels.map((l) => (
              <span key={l} className="card-tag">#{l}</span>
            ))}
            <span className="meta-spacer" />
            {state && <span className="card-stamp">{state}</span>}
            {entry.edited_since_read && <span className="card-stamp">edited</span>}
            {unread && <span className="unread-dot" aria-label="Unread" />}
          </span>
          <span className="card-title" data-unread={unread || undefined} data-kind={entry.kind} data-done={entry.done_at ? true : undefined}>
            {entry.title}
          </span>
          {text && <span className="card-snippet">{text}</span>}
        </Link>
      </div>

      {entry.asking && (
        <div className="card-actions">
          {entry.kind === 'task' && (
            <button type="button" className="pill" onClick={() => attention.setDone(entry, true)}>
              <Check size={13} /> Done
            </button>
          )}
          <button type="button" className="pill" aria-expanded={snoozing} onClick={() => setSnoozing(!snoozing)}>
            <Clock size={13} /> Snooze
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
