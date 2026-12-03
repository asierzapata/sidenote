// An urgent entry opens this in any open tab, on top of the push (step 4). It shows once
// per raise: "Keep it in the feed" remembers it in this browser until it's raised again.

import { useNavigate } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'

import type { Entry } from '../lib/api'
import { useAttention } from '../lib/actions'
import { authorColor, authorName, snippet, when } from '../lib/format'
import { useHome } from '../lib/queries'

const STORAGE_KEY = 'sidenote.seen-urgent'

function seen(): string[] {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]') as string[]
  } catch {
    return []
  }
}

/** A raise moves surfaced_at, so the same entry raised again shows again. */
const mark = (e: Entry) => `${e.id}@${e.surfaced_at}`

function remember(e: Entry) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...seen().slice(-50), mark(e)]))
  } catch {
    // Without storage it shows again on the next load, which is the safe side.
  }
}

export const urgentWaiting = (feed: Entry[] | undefined) => feed?.some((e) => e.asking && e.attention === 'urgent') ?? false

export function UrgentModal() {
  const { data } = useHome()
  const navigate = useNavigate()
  const attention = useAttention()
  const [, rerender] = useState(0)
  const first = useRef<HTMLButtonElement>(null)

  const entry = data?.feed.find((e) => e.asking && e.attention === 'urgent' && !seen().includes(mark(e)))

  useEffect(() => {
    if (entry) first.current?.focus()
  }, [entry?.id])

  if (!entry) return null
  const close = () => {
    remember(entry)
    rerender((n) => n + 1)
  }
  const text = snippet(entry.body)

  return (
    <div className="modal-backdrop" onKeyDown={(e) => e.key === 'Escape' && close()}>
      <div className="urgent" role="alertdialog" aria-modal="true" aria-labelledby="urgent-title">
        <div className="card-band urgent-band">
          <span className="card-band-mark" aria-hidden="true">!</span>
          <span className="card-band-label">Urgent · {when(entry.surfaced_at)}</span>
        </div>
        <div className="urgent-body">
          <span className="meta">
            <span className="dot" style={{ background: authorColor(entry.author) }} aria-hidden="true" />
            {authorName(entry.author)}
            {entry.labels.map((l) => (
              <span key={l} className="meta-quiet">#{l}</span>
            ))}
          </span>
          <h2 id="urgent-title" className="urgent-title">{entry.title}</h2>
          {text && <p className="urgent-snippet">{text}</p>}
        </div>
        <div className="urgent-actions">
          <button
            ref={first}
            type="button"
            className="pill pill-primary"
            onClick={() => {
              close()
              navigate({ to: '/entries/$id', params: { id: String(entry.id) } })
            }}
          >
            Read it
          </button>
          <button
            type="button"
            className="pill"
            onClick={() => {
              close()
              attention.snooze(entry, new Date(Date.now() + 60 * 60_000))
            }}
          >
            Snooze 1 hour
          </button>
          <button
            type="button"
            className="pill pill-quiet"
            onClick={() => {
              close()
              attention.dismiss(entry)
            }}
          >
            Dismiss
          </button>
          <span className="meta-spacer" />
          <button type="button" className="pill pill-quiet" onClick={close}>
            Keep it in the feed
          </button>
        </div>
      </div>
    </div>
  )
}
