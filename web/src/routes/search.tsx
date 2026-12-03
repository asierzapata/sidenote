import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'

import { EntryCard } from '../components/EntryCard'
import type { Kind } from '../lib/api'
import { localDay } from '../lib/format'
import { useAgents, useLabels, useSearch, type SearchParams } from '../lib/queries'

const KINDS: [Kind | '', string][] = [['', 'Any kind'], ['note', 'Notes'], ['task', 'Tasks'], ['report', 'Reports']]

export const Route = createFileRoute('/search')({
  validateSearch: (raw: Record<string, unknown>): SearchParams => {
    const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v : undefined)
    const kind = text(raw.kind)
    return {
      q: text(raw.q),
      label: text(raw.label),
      author: text(raw.author),
      kind: kind === 'note' || kind === 'task' || kind === 'report' ? kind : undefined,
    }
  },
  component: SearchScreen,
})

function SearchScreen() {
  const params = Route.useSearch()
  const navigate = useNavigate({ from: '/search' })
  const set = (patch: Partial<SearchParams>) => navigate({ search: (old) => ({ ...old, ...patch }), replace: true })

  // The field answers at once; the URL, and so the query, follows a moment later.
  const [text, setText] = useState(params.q ?? '')
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if ((params.q ?? '') === text.trim()) return
    const t = window.setTimeout(() => set({ q: text.trim() || undefined }), 200)
    return () => window.clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text])

  const { data: results, isPending, error } = useSearch(params)
  const { data: agents } = useAgents()
  const { data: labels } = useLabels()
  const filtered = !!(params.q || params.kind || params.label || params.author)
  const today = localDay(new Date())

  return (
    <main className="page search">
      <section className="search-main" aria-label="Search">
        <h1 className="visually-hidden">Search</h1>
        <form role="search" className="search-form" onSubmit={(e) => e.preventDefault()}>
          <label htmlFor="search-input" className="visually-hidden">Search entries and margin notes</label>
          <input
            id="search-input"
            ref={input}
            autoFocus
            type="search"
            className="search-input"
            placeholder="Search entries and your notes"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && input.current?.blur()}
          />
          <div className="search-filters">
            <label className="visually-hidden" htmlFor="f-kind">Kind</label>
            <select id="f-kind" className="filter" value={params.kind ?? ''} onChange={(e) => set({ kind: (e.target.value || undefined) as Kind | undefined })}>
              {KINDS.map(([v, l]) => <option key={l} value={v}>{l}</option>)}
            </select>
            <label className="visually-hidden" htmlFor="f-author">Written by</label>
            <select id="f-author" className="filter" value={params.author ?? ''} onChange={(e) => set({ author: e.target.value || undefined })}>
              <option value="">Anyone</option>
              <option value="owner">You</option>
              {agents?.map((a) => <option key={a.id} value={a.name}>{a.name}</option>)}
            </select>
            <label className="visually-hidden" htmlFor="f-label">Label</label>
            <select id="f-label" className="filter" value={params.label ?? ''} onChange={(e) => set({ label: e.target.value || undefined })}>
              <option value="">Any label</option>
              {labels?.map((l) => <option key={l.id} value={l.name}>#{l.name}</option>)}
              {params.label && !labels?.some((l) => l.name === params.label) && <option value={params.label}>#{params.label}</option>}
            </select>
            {filtered && (
              <button type="button" className="ghost" onClick={() => { setText(''); navigate({ search: {}, replace: true }) }}>
                Clear
              </button>
            )}
          </div>
        </form>

        {error ? (
          <p className="quiet">{error.message}</p>
        ) : isPending ? (
          <div aria-busy="true" />
        ) : results.length === 0 ? (
          <p className="quiet">{filtered ? 'Nothing matches.' : 'Nothing here yet.'}</p>
        ) : (
          <div className="feed">
            {!filtered && <h2 className="section-title">Latest</h2>}
            {results.map((e) => <EntryCard key={e.id} entry={e} today={today} />)}
          </div>
        )}
      </section>

      <aside className="rail" aria-label="Labels">
        <section className="rail-section" aria-labelledby="labels-title">
          <h2 id="labels-title" className="rail-title">Labels</h2>
          {labels?.length === 0 && <p className="rail-empty">No labels yet. Add one with #name when you write something down.</p>}
          <ul className="rail-list">
            {labels?.map((l) => (
              <li key={l.id}>
                <Link to="/search" search={{ label: l.name }} className="rail-row label-row" data-active={params.label === l.name || undefined}>
                  <span className="rail-row-title">#{l.name}</span>
                  <span className="rail-row-meta">{l.count}</span>
                </Link>
              </li>
            ))}
          </ul>
          {!!labels?.length && <Link to="/labels" className="rail-more">Rename or merge labels</Link>}
        </section>
      </aside>
    </main>
  )
}
