// An urgent entry opens this in any open tab, on top of the push (step 4). It shows once
// per raise: "Keep it in the feed" remembers it in this browser until it's raised again.

import { useNavigate } from '@tanstack/react-router'
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogContent,
  AlertDialogTitle,
} from '@ui-sdk/react/alert-dialog'
import { Button } from '@ui-sdk/react/button'
import { useRef, useState } from 'react'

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
  const entry = data?.feed.find((e) => e.asking && e.attention === 'urgent' && !seen().includes(mark(e)))
  // The dialog stays mounted while its exit plays, after `entry` has already gone: keep
  // showing the last one so the content doesn't empty out mid-fade.
  const last = useRef<Entry | undefined>(undefined)
  if (entry) last.current = entry
  const shown = entry ?? last.current

  if (!shown) return null
  const close = () => {
    remember(shown)
    rerender((n) => n + 1)
  }
  const text = snippet(shown.body)

  return (
    <AlertDialog open={!!entry} onOpenChange={(open) => !open && entry && close()}>
      <AlertDialogBackdrop className="ui-dialog-backdrop" />
      <AlertDialogContent className="urgent" initialFocus="[data-urgent-first]">
        <div className="card-band urgent-band">
          <span className="card-band-mark" aria-hidden="true">!</span>
          <span className="card-band-label">Urgent · {when(shown.surfaced_at)}</span>
        </div>
        <div className="urgent-body">
          <span className="meta">
            <span className="dot" style={{ background: authorColor(shown.author) }} aria-hidden="true" />
            {authorName(shown.author)}
            {shown.labels.map((l) => (
              <span key={l} className="meta-quiet">#{l}</span>
            ))}
          </span>
          <AlertDialogTitle className="urgent-title">{shown.title}</AlertDialogTitle>
          {text && <p className="urgent-snippet">{text}</p>}
        </div>
        <div className="urgent-actions">
          <Button
            data-urgent-first=""
            className="pill pill-primary"
            onClick={() => {
              close()
              navigate({ to: '/entries/$id', params: { id: String(shown.id) } })
            }}
          >
            Read it
          </Button>
          <Button
            className="pill"
            onClick={() => {
              close()
              attention.snooze(shown, new Date(Date.now() + 60 * 60_000))
            }}
          >
            Snooze 1 hour
          </Button>
          <Button
            className="pill pill-quiet"
            onClick={() => {
              close()
              attention.dismiss(shown)
            }}
          >
            Dismiss
          </Button>
          <span className="meta-spacer" />
          <Button className="pill pill-quiet" onClick={close}>
            Keep it in the feed
          </Button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  )
}
