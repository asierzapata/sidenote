// Snooze presets with the exact time each resolves to, plus a picked date and time. Acts
// on tap; the caller shows an Undo toast instead of asking to confirm.

import { useEffect, useRef, useState } from 'react'

import { localDay } from '../lib/format'
import { presets } from '../lib/snooze'
import { Calendar, Clock } from './Icons'

export function SnoozeMenu({ onPick, onClose }: { onPick: (until: Date) => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [picking, setPicking] = useState(false)
  const [custom, setCustom] = useState('')

  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>('button')?.focus()
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) onClose()
    }
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', close)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', close)
    }
  }, [onClose])

  const minimum = `${localDay(new Date())}T00:00`
  const customDate = custom ? new Date(custom) : null
  const customOk = customDate && customDate.getTime() > Date.now()

  return (
    <>
      <div className="sheet-backdrop" aria-hidden="true" />
      <div ref={ref} className="snooze-menu" role="dialog" aria-label="Snooze until">
        <p className="snooze-menu-hint">Snooze until… It stays in the feed and asks again then.</p>
        <div className="snooze-menu-list">
          {presets().map((p) => (
            <button key={p.label} type="button" className="menu-item" onClick={() => onPick(p.until)}>
              <Clock />
              <span className="menu-item-label">{p.label}</span>
              <span className="menu-item-meta">{p.when}</span>
            </button>
          ))}
        </div>
        <div className="snooze-menu-list snooze-menu-custom">
          {picking ? (
            <form
              className="snooze-pick"
              onSubmit={(e) => {
                e.preventDefault()
                if (customOk) onPick(customDate)
              }}
            >
              <input
                type="datetime-local"
                aria-label="Snooze until"
                min={minimum}
                value={custom}
                autoFocus
                onChange={(e) => setCustom(e.target.value)}
              />
              <button type="submit" className="button button-primary" disabled={!customOk}>
                Snooze
              </button>
            </form>
          ) : (
            <button type="button" className="menu-item menu-item-quiet" onClick={() => setPicking(true)}>
              <Calendar />
              <span className="menu-item-label">Pick a date and time…</span>
            </button>
          )}
        </div>
      </div>
    </>
  )
}
