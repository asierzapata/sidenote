// Command & Search Palette (⌘K). Uses native <dialog closedby="any"> with a
// coordinate-check fallback for Safari where `closedBy` is not yet supported.

import { useNavigate } from '@tanstack/react-router'
import { useEffect, useMemo, useRef, useState } from 'react'

import { authorColor, authorName, when } from '../lib/format'
import { useLabels, useSearch } from '../lib/queries'
import { AgentsIcon, Calendar, Close, Desk, Hash, Plus, Search, Sliders } from './Icons'

type Props = {
  open: boolean
  onClose: () => void
  onCapture: () => void
  onPreferences: () => void
}

type PaletteItem =
  | { id: string; group: 'Entries'; title: string; meta: string; dot: string; run: () => void }
  | { id: string; group: 'Go to' | 'Labels'; title: string; meta?: string; icon: 'desk' | 'calendar' | 'agents' | 'search' | 'plus' | 'sliders' | 'hash'; run: () => void }

export function CommandPalette({ open, onClose, onCapture, onPreferences }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [debounced, setDebounced] = useState('')
  const [active, setActive] = useState(0)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open) {
      setQuery('')
      setDebounced('')
      setActive(0)
      if (!dialog.open) dialog.showModal()
      requestAnimationFrame(() => inputRef.current?.focus())
    } else if (dialog.open) {
      dialog.close()
    }
  }, [open])

  // Safari fallback for closedby="any" light dismiss.
  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return
    const onClick = (e: MouseEvent) => {
      if (e.target !== dialog) return
      const rect = dialog.getBoundingClientRect()
      const inside =
        rect.top <= e.clientY &&
        e.clientY <= rect.top + rect.height &&
        rect.left <= e.clientX &&
        e.clientX <= rect.left + rect.width
      if (!inside) dialog.close()
    }
    dialog.addEventListener('click', onClick)
    return () => dialog.removeEventListener('click', onClick)
  }, [])

  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(query.trim()), 150)
    return () => window.clearTimeout(t)
  }, [query])

  const { data: results } = useSearch(debounced ? { q: debounced } : {})
  const { data: labels } = useLabels()

  const items = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLowerCase()
    const list: PaletteItem[] = []

    const go = (run: () => void) => () => {
      onClose()
      run()
    }

    const actions: PaletteItem[] = [
      { id: 'act-capture', group: 'Go to', title: 'Write something down', meta: 'N', icon: 'plus', run: go(onCapture) },
      { id: 'nav-today', group: 'Go to', title: 'Today (The Desk)', icon: 'desk', run: go(() => navigate({ to: '/' })) },
      { id: 'nav-days', group: 'Go to', title: 'Days (The Ledger)', icon: 'calendar', run: go(() => navigate({ to: '/days' })) },
      { id: 'nav-agents', group: 'Go to', title: 'Agents (Correspondents)', icon: 'agents', run: go(() => navigate({ to: '/agents' })) },
      { id: 'nav-search', group: 'Go to', title: 'Full archive & search', meta: '/', icon: 'search', run: go(() => navigate({ to: '/search', search: debounced ? { q: debounced } : {} })) },
      { id: 'nav-prefs', group: 'Go to', title: 'Preferences & push notifications', icon: 'sliders', run: go(onPreferences) },
    ]

    if (debounced && results?.length) {
      for (const e of results.slice(0, 6)) {
        list.push({
          id: `entry-${e.id}`,
          group: 'Entries',
          title: e.title,
          meta: `${authorName(e.author)} · ${when(e.surfaced_at)}`,
          dot: authorColor(e.author),
          run: go(() => navigate({ to: '/entries/$id', params: { id: String(e.id) } })),
        })
      }
    }

    for (const a of actions) {
      if (!q || a.title.toLowerCase().includes(q)) list.push(a)
    }

    if (labels?.length) {
      const matchedLabels = labels.filter((l) => !q || l.name.toLowerCase().includes(q.replace(/^#/, ''))).slice(0, 5)
      for (const l of matchedLabels) {
        list.push({
          id: `label-${l.id}`,
          group: 'Labels',
          title: `#${l.name}`,
          meta: `${l.count}`,
          icon: 'hash',
          run: go(() => navigate({ to: '/', search: { label: l.name } })),
        })
      }
    }

    if (!debounced && results?.length) {
      for (const e of results.slice(0, 4)) {
        list.push({
          id: `recent-${e.id}`,
          group: 'Entries',
          title: e.title,
          meta: `${authorName(e.author)} · ${when(e.surfaced_at)}`,
          dot: authorColor(e.author),
          run: go(() => navigate({ to: '/entries/$id', params: { id: String(e.id) } })),
        })
      }
    }

    return list
  }, [query, debounced, results, labels, navigate, onClose, onCapture, onPreferences])

  const clamped = items.length ? Math.min(active, items.length - 1) : 0

  function renderIcon(item: PaletteItem) {
    if ('dot' in item) return <span className="dot" style={{ background: item.dot }} aria-hidden="true" />
    switch (item.icon) {
      case 'desk': return <Desk size={15} />
      case 'calendar': return <Calendar size={15} />
      case 'agents': return <AgentsIcon size={15} />
      case 'search': return <Search size={15} />
      case 'plus': return <Plus size={15} />
      case 'sliders': return <Sliders size={15} />
      case 'hash': return <Hash size={14} />
    }
  }

  // Group items while preserving flat index for keyboard navigation.
  const groups: { name: string; entries: { item: PaletteItem; index: number }[] }[] = []
  items.forEach((item, index) => {
    let g = groups.find((x) => x.name === item.group)
    if (!g) {
      g = { name: item.group, entries: [] }
      groups.push(g)
    }
    g.entries.push({ item, index })
  })

  return (
    <dialog
      ref={dialogRef}
      className="paper-dialog palette-dialog"
      aria-label="Command palette"
      onClose={onClose}
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className="palette-head">
        <Search size={16} />
        <input
          ref={inputRef}
          type="search"
          className="palette-input"
          placeholder="Jump to an entry, #label, or section…"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setActive(0)
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              setActive((i) => (items.length ? (i + 1) % items.length : 0))
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              setActive((i) => (items.length ? (i - 1 + items.length) % items.length : 0))
            } else if (e.key === 'Enter' && items[clamped]) {
              e.preventDefault()
              items[clamped]!.run()
            }
          }}
        />
        <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
          <Close size={15} />
        </button>
      </div>

      <div className="palette-body" role="listbox" aria-label="Results">
        {groups.length === 0 ? (
          <p className="palette-empty">Nothing matches “{query}”.</p>
        ) : (
          groups.map((g) => (
            <div key={g.name} className="palette-group">
              <div className="palette-group-title">{g.name}</div>
              {g.entries.map(({ item, index }) => (
                <button
                  key={item.id}
                  type="button"
                  role="option"
                  aria-selected={index === clamped}
                  className="palette-row"
                  data-active={index === clamped || undefined}
                  onMouseEnter={() => setActive(index)}
                  onClick={item.run}
                >
                  <span className="palette-row-icon">{renderIcon(item)}</span>
                  <span className="palette-row-title">{item.title}</span>
                  {item.meta && <span className="palette-row-meta">{item.meta}</span>}
                </button>
              ))}
            </div>
          ))
        )}
      </div>

      <div className="palette-foot">
        <span><kbd>↑</kbd><kbd>↓</kbd> navigate</span>
        <span><kbd>↵</kbd> open</span>
        <span><kbd>Esc</kbd> close</span>
      </div>
    </dialog>
  )
}
