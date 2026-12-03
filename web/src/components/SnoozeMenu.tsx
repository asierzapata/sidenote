// Linear-inspired Snooze popover: natural-language quick input ("2h", "6pm", "fri 9am"),
// 4 presets with right-aligned tabular timestamps, keyboard arrow navigation, and custom picker.

import { useEffect, useMemo, useRef, useState } from 'react'

import { localDay } from '../lib/format'
import { parseSnooze, presets, type Preset } from '../lib/snooze'
import { Calendar, Clock } from './Icons'

export function SnoozeMenu({ onPick, onClose }: { onPick: (until: Date) => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const [typed, setTyped] = useState('')
  const [active, setActive] = useState(0)
  const [picking, setPicking] = useState(false)
  const [custom, setCustom] = useState('')

  useEffect(() => {
    inputRef.current?.focus()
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

  const options = useMemo<Preset[]>(() => {
    const base = presets()
    const match = parseSnooze(typed)
    if (match) return [match, ...base]
    if (!typed.trim()) return base
    const q = typed.trim().toLowerCase()
    const filtered = base.filter((p) => p.label.toLowerCase().includes(q) || p.when.toLowerCase().includes(q))
    return filtered.length ? filtered : base
  }, [typed])

  const clamped = options.length ? Math.min(active, options.length - 1) : 0
  const minimum = `${localDay(new Date())}T00:00`
  const customDate = custom ? new Date(custom) : null
  const customOk = customDate && customDate.getTime() > Date.now()

  return (
    <>
      <div className="sheet-backdrop" onClick={onClose} aria-hidden="true" />
      <div ref={ref} className="snooze-menu" role="dialog" aria-label="Snooze until">
        <div className="sheet-handle" aria-hidden="true" />
        <div className="snooze-menu-search">
          <input
            ref={inputRef}
            type="text"
            className="snooze-typed"
            placeholder="Try: 2h, 6pm, tomorrow 9am, fri…"
            value={typed}
            onChange={(e) => {
              setTyped(e.target.value)
              setActive(0)
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                setActive((i) => (options.length ? (i + 1) % options.length : 0))
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setActive((i) => (options.length ? (i - 1 + options.length) % options.length : 0))
              } else if (e.key === 'Enter' && options[clamped]) {
                e.preventDefault()
                onPick(options[clamped]!.until)
              }
            }}
          />
        </div>

        <div className="snooze-menu-list" role="listbox" aria-label="Snooze options">
          {options.map((p, idx) => (
            <button
              key={`${p.label}-${p.when}-${idx}`}
              type="button"
              role="option"
              aria-selected={idx === clamped}
              className="menu-item"
              data-active={idx === clamped || undefined}
              onMouseEnter={() => setActive(idx)}
              onClick={() => onPick(p.until)}
            >
              <Clock size={14} />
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
              <button type="submit" className="pill pill-primary pill-small" disabled={!customOk}>
                Snooze
              </button>
            </form>
          ) : (
            <button type="button" className="menu-item menu-item-quiet" onClick={() => setPicking(true)}>
              <Calendar size={14} />
              <span className="menu-item-label">Pick a date and time…</span>
            </button>
          )}
        </div>
      </div>
    </>
  )
}
