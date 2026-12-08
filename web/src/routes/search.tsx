import { useQueryClient } from '@tanstack/react-query'
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { Button } from '@ui-sdk/react/button'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from '@ui-sdk/react/segmented-control'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui-sdk/react/select'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'

import { Check, Close, Search } from '../components/Icons'
import { SnoozePopover } from '../components/SnoozePopover'
import { useAttention } from '../lib/actions'
import { hasOpenOverlay } from '../lib/keyboard'
import { setNavList } from '../lib/nav-list'
import type { Entry, Kind, SearchScope } from '../lib/api'
import {
  askingLabel,
  authorColor,
  authorName,
  dayDate,
  formatCount,
  isSettled,
  isUnread,
  localDay,
  relativeDay,
  snippet,
  time,
  when,
} from '../lib/format'
import { useToast } from '../components/Toast'
import { useAgents, useEntryAction, useLabels, useSearchPages, type SearchParams } from '../lib/queries'

const SCOPES: readonly SearchScope[] = ['all', 'asking', 'open', 'unread', 'deleted']
const isScope = (v: unknown): v is SearchScope => typeof v === 'string' && (SCOPES as readonly string[]).includes(v)
const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)

const KIND_ITEMS: { value: string; label: string }[] = [
  { value: '__any__', label: 'Any kind' },
  { value: 'report', label: 'Reports' },
  { value: 'task', label: 'Tasks' },
  { value: 'note', label: 'Notes' },
]

export const Route = createFileRoute('/search')({
  validateSearch: (raw: Record<string, unknown>): SearchParams => {
    const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v : undefined)
    const kind = text(raw.kind)
    const scope = isScope(raw.scope) && raw.scope !== 'all' ? raw.scope : undefined
    return {
      q: text(raw.q),
      label: text(raw.label),
      author: text(raw.author),
      kind: kind === 'note' || kind === 'task' || kind === 'report' ? kind : undefined,
      scope,
      from: isDate(raw.from) ? raw.from : undefined,
      to: isDate(raw.to) ? raw.to : undefined,
    }
  },
  component: SearchScreen,
})

function archiveDate(iso: string, today: string): string {
  const d = new Date(iso)
  if (localDay(d) === today) return time(iso)
  return relativeDay(d, dayDate(today))
}

function entryState(e: Entry, today: string): string | null {
  if (e.kind === 'task' && e.done_at) return 'done'
  if (e.snoozed_until && !e.asking) return `snoozed · ${when(e.snoozed_until)}`
  if (e.dismissed_at) return 'dismissed'
  if (e.kind === 'task' && e.due_on && e.due_on !== today) {
    return `due ${relativeDay(dayDate(e.due_on))}`
  }
  return null
}

function escapeRegExp(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function HighlightText({ text, query }: { text: string; query?: string }) {
  const terms = (query ?? '')
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/"/g, ''))
    .filter((t) => t.length >= 2)

  if (terms.length === 0) return <>{text}</>

  const re = new RegExp(`(${terms.map(escapeRegExp).join('|')})`, 'gi')
  const parts = text.split(re)
  if (parts.length === 1) return <>{text}</>

  return (
    <>
      {parts.map((part, idx) =>
        idx % 2 === 1 ? (
          <mark key={idx} className="sr-mark">
            {part}
          </mark>
        ) : (
          <Fragment key={idx}>{part}</Fragment>
        ),
      )}
    </>
  )
}

function SearchScreen() {
  const params = Route.useSearch()
  const navigate = useNavigate({ from: '/search' })
  const attention = useAttention()

  const set = (patch: Partial<SearchParams>) =>
    navigate({ search: (old) => ({ ...old, ...patch }), replace: true })

  const [text, setText] = useState(params.q ?? '')
  const scope: SearchScope = params.scope ?? 'all'
  const setScope = (val: SearchScope) => set({ scope: val === 'all' ? undefined : val })
  const [focusedIdx, setFocusedIdx] = useState(0)
  const [snoozeOpenId, setSnoozeOpenId] = useState<number | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setText(params.q ?? '')
  }, [params.q])

  // Auto-focus only on fine-pointer desktops so mobile visits don't pop the software keyboard.
  useEffect(() => {
    if (window.matchMedia('(pointer: fine)').matches) {
      inputRef.current?.focus()
    }
  }, [])

  useEffect(() => {
    if ((params.q ?? '') === text.trim()) return
    const t = window.setTimeout(() => set({ q: text.trim() || undefined }), 200)
    return () => window.clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text])

  const {
    data: pagesData,
    isPending,
    error,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
    refetch,
  } = useSearchPages({
    ...params,
    scope: scope === 'all' ? undefined : scope,
  })
  const action = useEntryAction()
  const toast = useToast()
  const client = useQueryClient()
  const restore = (entry: Entry) =>
    action.mutate(
      { kind: 'restore', id: entry.id },
      {
        onSuccess: () => {
          client.invalidateQueries({ queryKey: ['search'] })
          toast({ message: `Restored “${entry.title}”` })
        },
        onError: (e) => toast({ message: e.message }),
      },
    )
  const { data: agents } = useAgents()
  const { data: labels } = useLabels()
  const today = localDay(new Date())

  const entries = useMemo(() => pagesData?.pages.flatMap((p) => p.entries) ?? [], [pagesData])

  const navigableIds = useMemo(() => entries.filter((e) => !e.deleted_at).map((e) => e.id), [entries])
  const filtered = !!(params.q || params.kind || params.label || params.author || params.from || params.to || scope !== 'all')
  const clampedFocus = entries.length > 0 ? Math.min(focusedIdx, entries.length - 1) : -1

  // Capture phase lets `/` focus the inline search box before the root shell opens CommandPalette.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable)) return
      if (e.metaKey || e.ctrlKey || e.altKey || hasOpenOverlay()) return

      if (e.key === '/') {
        e.preventDefault()
        inputRef.current?.focus()
      } else if (e.key === 'j' && entries.length > 0) {
        e.preventDefault()
        const next = Math.min(entries.length - 1, Math.max(0, clampedFocus) + 1)
        setFocusedIdx(next)
        document.getElementById(`entry-${entries[next]!.id}`)?.scrollIntoView({ block: 'nearest' })
      } else if (e.key === 'k' && entries.length > 0) {
        e.preventDefault()
        const next = Math.max(0, clampedFocus - 1)
        setFocusedIdx(next)
        document.getElementById(`entry-${entries[next]!.id}`)?.scrollIntoView({ block: 'nearest' })
      } else if (e.key === 'Enter' && clampedFocus >= 0) {
        const entry = entries[clampedFocus]
        if (entry) {
          e.preventDefault()
          if (entry.deleted_at) {
            navigate({ to: '/entries/$id', params: { id: String(entry.id) }, search: { deleted: '1' } })
          } else {
            setNavList(navigableIds, 'Search')
            navigate({ to: '/entries/$id', params: { id: String(entry.id) } })
          }
        }
      } else if (e.key === 'd' && clampedFocus >= 0) {
        const entry = entries[clampedFocus]
        if (entry?.asking) {
          e.preventDefault()
          attention.dismiss(entry)
        }
      } else if (e.key === 's' && clampedFocus >= 0) {
        const entry = entries[clampedFocus]
        if (entry?.asking) {
          e.preventDefault()
          setSnoozeOpenId((id) => (id === entry.id ? null : entry.id))
        }
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [entries, navigableIds, clampedFocus, navigate, attention])

  const authorItems = useMemo(() => {
    const base = [
      { value: '__any__', label: 'Any author' },
      { value: 'owner', label: 'You' },
      ...(agents ?? []).map((a) => ({ value: a.name, label: a.name })),
    ]
    if (params.author && params.author !== 'owner' && !agents?.some((a) => a.name === params.author)) {
      base.push({ value: params.author, label: params.author })
    }
    return base
  }, [agents, params.author])

  const labelItems = useMemo(() => {
    const base = [
      { value: '__any__', label: 'Any label' },
      ...(labels ?? []).map((l) => ({ value: l.name, label: `#${l.name}` })),
    ]
    if (params.label && !labels?.some((l) => l.name === params.label)) {
      base.push({ value: params.label, label: `#${params.label}` })
    }
    return base
  }, [labels, params.label])

  const resetAll = () => {
    setText('')
    navigate({ search: {}, replace: true })
  }

  const countText =
    isPending && !pagesData
      ? 'Searching…'
      : `${formatCount(entries.length)}${hasNextPage ? '+' : ''} ${entries.length === 1 && !hasNextPage ? 'entry' : 'entries'}`

  const scopeItems = (
    <>
      <SegmentedControlIndicator className="sr-seg-ind" />
      <SegmentedControlItem value="all" className="sr-seg-item">
        All
      </SegmentedControlItem>
      <SegmentedControlItem value="asking" className="sr-seg-item">
        Needs you
      </SegmentedControlItem>
      <SegmentedControlItem value="open" className="sr-seg-item">
        Open tasks
      </SegmentedControlItem>
      <SegmentedControlItem value="unread" className="sr-seg-item">
        Unread
      </SegmentedControlItem>
      <SegmentedControlItem value="deleted" className="sr-seg-item">
        Deleted
      </SegmentedControlItem>
    </>
  )

  return (
    <main className="sr-root">
      <header className="lg-bar sr-bar">
        <div className="lg-bar-left sr-bar-left">
          <h1 className="lg-title">Archive</h1>
          <span className="sr-bar-meta">{countText}</span>
        </div>

        <div className="lg-bar-right sr-bar-right">
          <Link to="/labels" className="sr-manage-link sr-manage-mobile">
            Labels
          </Link>
          <SegmentedControl
            aria-label="Quick status filter"
            className="sr-seg sr-scope-desktop"
            value={scope}
            onValueChange={(val) => {
              if (isScope(val)) setScope(val)
            }}
          >
            {scopeItems}
          </SegmentedControl>
        </div>
      </header>

      <div className="sr-scope-mobile-wrap">
        <SegmentedControl
          aria-label="Quick status filter"
          className="sr-seg sr-scope-mobile"
          value={scope}
          onValueChange={(val) => {
            if (isScope(val)) setScope(val)
          }}
        >
          {scopeItems}
        </SegmentedControl>
      </div>

      <section className="sr-query" aria-label="Search and filters">
        <form className="sr-input-row" role="search" onSubmit={(e) => e.preventDefault()}>
          <span className="sr-search-icon" aria-hidden="true">
            <Search size={16} />
          </span>
          <Field className="sr-search-field">
            <FieldLabel className="visually-hidden">Search entries and margin notes</FieldLabel>
            <Input
              ref={inputRef}
              type="search"
              className="sr-input"
              placeholder="Search entries and margin notes…"
              value={text}
              onValueChange={setText}
              onKeyDown={(e) => e.key === 'Escape' && inputRef.current?.blur()}
            />
          </Field>
          {text && (
            <Button
              className="sr-input-clear"
              aria-label="Clear search query"
              onClick={() => setText('')}
            >
              <Close size={12} />
            </Button>
          )}
        </form>

        <div className="sr-token-row">
          <div className="sr-tokens-left">
            <Select
              items={KIND_ITEMS}
              value={params.kind ?? '__any__'}
              onValueChange={(val) =>
                set({ kind: !val || val === '__any__' ? undefined : (val as Kind) })
              }
              presentation="auto"
            >
              <SelectTrigger
                className="sr-select-trigger"
                aria-label="Filter by kind"
                data-active={params.kind ? true : undefined}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="sr-select-content" sideOffset={6}>
                {KIND_ITEMS.map((it) => (
                  <SelectItem key={it.value} value={it.value} className="sr-select-item">
                    {it.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select
              items={authorItems}
              value={params.author ?? '__any__'}
              onValueChange={(val) => set({ author: !val || val === '__any__' ? undefined : val })}
              presentation="auto"
            >
              <SelectTrigger
                className="sr-select-trigger"
                aria-label="Filter by author"
                title={params.author ? (params.author === 'owner' ? 'You' : params.author) : undefined}
                data-active={params.author ? true : undefined}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="sr-select-content" sideOffset={6}>
                <SelectItem value="__any__" className="sr-select-item">
                  Any author
                </SelectItem>
                <SelectItem value="owner" className="sr-select-item">
                  <span className="dot" style={{ background: 'var(--color-text-tertiary)' }} aria-hidden="true" />
                  <span className="sr-select-item-text">You</span>
                </SelectItem>
                {agents?.map((a) => (
                  <SelectItem key={a.id} value={a.name} className="sr-select-item" title={a.name}>
                    <span className="dot" style={{ background: a.color }} aria-hidden="true" />
                    <span className="sr-select-item-text" dir="auto">{a.name}</span>
                  </SelectItem>
                ))}
                {params.author &&
                  params.author !== 'owner' &&
                  !agents?.some((a) => a.name === params.author) && (
                    <SelectItem value={params.author} className="sr-select-item" title={params.author}>
                      <span className="sr-select-item-text" dir="auto">{params.author}</span>
                    </SelectItem>
                  )}
              </SelectContent>
            </Select>

            <Select
              items={labelItems}
              value={params.label ?? '__any__'}
              onValueChange={(val) => set({ label: !val || val === '__any__' ? undefined : val })}
              presentation="auto"
            >
              <SelectTrigger
                className="sr-select-trigger"
                aria-label="Filter by label"
                title={params.label ? `#${params.label}` : undefined}
                data-active={params.label ? true : undefined}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="sr-select-content" sideOffset={6}>
                <SelectItem value="__any__" className="sr-select-item">
                  Any label
                </SelectItem>
                {labels?.map((l) => (
                  <SelectItem key={l.id} value={l.name} className="sr-select-item" title={`#${l.name}`}>
                    <span className="sr-select-item-text">#{l.name}</span>
                    <span className="sr-select-count">{formatCount(l.count)}</span>
                  </SelectItem>
                ))}
                {params.label && !labels?.some((l) => l.name === params.label) && (
                  <SelectItem value={params.label} className="sr-select-item" title={`#${params.label}`}>
                    <span className="sr-select-item-text">#{params.label}</span>
                  </SelectItem>
                )}
              </SelectContent>
            </Select>

            <div className="sr-date-range" data-active={params.from || params.to ? true : undefined}>
              <Field className="sr-date-field">
                <FieldLabel className="sr-date-label">From</FieldLabel>
                <Input
                  type="date"
                  className="sr-date-input"
                  aria-label="From date"
                  value={params.from ?? ''}
                  onValueChange={(val) => set({ from: isDate(val) ? val : undefined })}
                />
              </Field>
              <span className="sr-date-sep" aria-hidden="true">–</span>
              <Field className="sr-date-field">
                <FieldLabel className="sr-date-label">To</FieldLabel>
                <Input
                  type="date"
                  className="sr-date-input"
                  aria-label="To date"
                  value={params.to ?? ''}
                  onValueChange={(val) => set({ to: isDate(val) ? val : undefined })}
                />
              </Field>
              {(params.from || params.to) && (
                <Button
                  className="sr-date-clear"
                  aria-label="Clear date range"
                  onClick={() => set({ from: undefined, to: undefined })}
                >
                  <Close size={11} />
                </Button>
              )}
            </div>

            {filtered && (
              <Button className="sr-reset-btn" onClick={resetAll}>
                Reset
              </Button>
            )}
          </div>

          <div className="sr-tokens-right">
            <span className="lg-keys-hint sr-keys-hint" aria-hidden="true">
              <kbd>/</kbd> search · <kbd>J</kbd>
              <kbd>K</kbd> move · <kbd>↵</kbd> open
            </span>
            <Link to="/labels" className="sr-manage-link">
              Manage labels
            </Link>
          </div>
        </div>
      </section>

      <section className="sr-table-wrap" aria-label="Archive register">
        <div className="sr-head" aria-hidden="true">
          <span>Date</span>
          <span>Author</span>
          <span>Entry</span>
          <span className="sr-head-right">Kind / State</span>
        </div>

        {error ? (
          <div className="sr-empty">
            <p className="sr-empty-title">Could not load archive</p>
            <p className="sr-empty-sub">{error.message}</p>
            <Button className="sr-reset-btn" onClick={() => refetch()}>
              Retry
            </Button>
          </div>
        ) : isPending && !pagesData ? (
          <div className="lg-loading" aria-busy="true" />
        ) : entries.length === 0 ? (
          <div className="sr-empty">
            <p className="sr-empty-title">
              {scope === 'deleted' ? 'Nothing deleted' : filtered ? 'No archive rows match' : 'Nothing recorded yet'}
            </p>
            <p className="sr-empty-sub">
              {scope === 'deleted'
                ? 'Deleted entries are kept here for good, so you can always bring one back.'
                : filtered
                ? 'Broaden your query or reset active filters.'
                : 'Notes, tasks, and agent reports will accumulate here.'}
            </p>
            {filtered && (
              <Button className="sr-reset-btn" onClick={resetAll}>
                Reset filters
              </Button>
            )}
          </div>
        ) : (
          entries.map((entry, idx) => {
            const urgent = entry.asking && entry.attention === 'urgent'
            const unread = isUnread(entry)
            const quiet = isSettled(entry)
            const state = entryState(entry, today)
            const snip = snippet(entry.body)
            const dateLabel = archiveDate(entry.surfaced_at, today)
            const authorLabel = authorName(entry.author)
            const authorFilterVal =
              entry.author.kind === 'agent'
                ? entry.author.name
                : entry.author.kind === 'owner'
                  ? 'owner'
                  : undefined

            return (
              <article
                key={entry.id}
                id={`entry-${entry.id}`}
                className="sr-row"
                data-focused={idx === clampedFocus || undefined}
                data-asking={entry.asking ? (urgent ? 'urgent' : 'normal') : undefined}
                data-quiet={quiet || undefined}
                onMouseEnter={() => setFocusedIdx(idx)}
              >
                <div className="sr-col-date">
                  <time>{dateLabel}</time>
                  {unread && <span className="unread-dot" aria-label="Unread" />}
                </div>

                <div className="sr-col-author">
                  {authorFilterVal ? (
                    <Button
                      className="sr-author-btn"
                      title={`Filter by ${authorLabel}`}
                      onClick={() => set({ author: authorFilterVal })}
                    >
                      <span className="dot" style={{ background: authorColor(entry.author) }} aria-hidden="true" />
                      <span className="sr-author-name" dir="auto">{authorLabel}</span>
                    </Button>
                  ) : (
                    <span className="sr-author-static" title={authorLabel}>
                      <span className="dot" style={{ background: authorColor(entry.author) }} aria-hidden="true" />
                      <span className="sr-author-name" dir="auto">{authorLabel}</span>
                    </span>
                  )}
                </div>

                <div className="sr-mobile-meta">
                  <span className="dot" style={{ background: authorColor(entry.author) }} aria-hidden="true" />
                  <span className="sr-mobile-author" dir="auto" title={authorLabel}>{authorLabel}</span>
                  <span className="sr-mobile-sep" aria-hidden="true">·</span>
                  <span className="sr-mobile-kind">{entry.kind}</span>
                  {(entry.asking || state) && (
                    <>
                      <span className="sr-mobile-sep" aria-hidden="true">·</span>
                      <span
                        className="sr-mobile-state"
                        data-asking={entry.asking ? (urgent ? 'urgent' : 'normal') : undefined}
                      >
                        {entry.asking ? askingLabel(entry) : state}
                      </span>
                    </>
                  )}
                  {entry.edited_since_read && <span className="sr-edited-stamp sr-mobile-edited">edited</span>}
                  <span className="sr-mobile-date">
                    <time>{dateLabel}</time>
                    {unread && <span className="unread-dot" aria-label="Unread" />}
                  </span>
                </div>

                <div className="sr-col-entry">
                  {entry.kind === 'task' && !entry.deleted_at && (
                    <Checkbox
                      className="lg-check lg-row-check"
                      checked={!!entry.done_at}
                      aria-label={entry.done_at ? `Reopen ${entry.title}` : `Complete ${entry.title}`}
                      onCheckedChange={() => attention.setDone(entry, !entry.done_at)}
                    >
                      <CheckboxIndicator className="lg-check-ind">
                        <Check size={10} />
                      </CheckboxIndicator>
                    </Checkbox>
                  )}
                  {entry.deleted_at ? (
                    <Link
                      to="/entries/$id"
                      params={{ id: String(entry.id) }}
                      search={{ deleted: '1' }}
                      className="sr-entry-link"
                      data-deleted
                    >
                      <span className="sr-entry-line">
                        <span
                          className="sr-entry-title"
                          dir="auto"
                          data-unread={unread || undefined}
                          data-done={entry.done_at ? true : undefined}
                        >
                          <HighlightText text={entry.title} query={params.q} />
                        </span>
                        {entry.labels.length > 0 && (
                          <span className="sr-inline-tags">
                            {entry.labels.slice(0, 3).map((l) => (
                              <span key={l} className="sr-tag" title={`#${l}`}>
                                #{l}
                              </span>
                            ))}
                            {entry.labels.length > 3 && (
                              <span
                                className="sr-tag-more"
                                title={entry.labels
                                  .slice(3)
                                  .map((l) => `#${l}`)
                                  .join(', ')}
                              >
                                +{entry.labels.length - 3}
                              </span>
                            )}
                          </span>
                        )}
                      </span>
                      {snip && (
                        <span className="sr-entry-snippet" dir="auto">
                          <HighlightText text={snip} query={params.q} />
                        </span>
                      )}
                    </Link>
                  ) : (
                  <Link
                    to="/entries/$id"
                    params={{ id: String(entry.id) }}
                    className="sr-entry-link"
                    onClick={() => setNavList(navigableIds, 'Search')}
                  >
                    <span className="sr-entry-line">
                      <span
                        className="sr-entry-title"
                        dir="auto"
                        data-unread={unread || undefined}
                        data-done={entry.done_at ? true : undefined}
                      >
                        <HighlightText text={entry.title} query={params.q} />
                      </span>
                      {entry.labels.length > 0 && (
                        <span className="sr-inline-tags">
                          {entry.labels.slice(0, 3).map((l) => (
                            <span key={l} className="sr-tag" title={`#${l}`}>
                              #{l}
                            </span>
                          ))}
                          {entry.labels.length > 3 && (
                            <span
                              className="sr-tag-more"
                              title={entry.labels
                                .slice(3)
                                .map((l) => `#${l}`)
                                .join(', ')}
                            >
                              +{entry.labels.length - 3}
                            </span>
                          )}
                        </span>
                      )}
                    </span>
                    {snip && (
                      <span className="sr-entry-snippet" dir="auto">
                        <HighlightText text={snip} query={params.q} />
                      </span>
                    )}
                  </Link>
                  )}
                </div>

                <div
                  className="sr-col-status"
                  data-mobile-empty={(!entry.asking && !entry.deleted_at) || undefined}
                  data-indent={(entry.kind === 'task' && !entry.deleted_at) || undefined}
                >
                  <div className="sr-status-line">
                    {entry.edited_since_read && <span className="sr-edited-stamp">edited</span>}
                    <span
                      className="sr-kind"
                      data-asking={entry.asking ? (urgent ? 'urgent' : 'normal') : undefined}
                      title={entry.asking ? askingLabel(entry) : (state ?? entry.kind)}
                    >
                      {entry.asking ? askingLabel(entry) : (state ?? entry.kind)}
                    </span>
                  </div>
                  {entry.deleted_at && (
                    <div className="sr-row-actions">
                      <span className="sr-kind">Deleted {when(entry.deleted_at)}</span>
                      <Button
                        className="pill pill-small lg-action-btn"
                        aria-label={`Restore ${entry.title}`}
                        onClick={() => restore(entry)}
                      >
                        Restore
                      </Button>
                    </div>
                  )}
                  {entry.asking && !entry.deleted_at && (
                    <div className="sr-row-actions">
                      {entry.kind === 'task' && (
                        <Button
                          className="pill pill-small lg-action-btn"
                          aria-label={`Mark ${entry.title} done`}
                          onClick={() => attention.setDone(entry, true)}
                        >
                          <Check size={12} />
                          <span>Done</span>
                        </Button>
                      )}
                      <SnoozePopover
                        entryTitle={entry.title}
                        size="sm"
                        align="end"
                        open={snoozeOpenId === entry.id}
                        onOpenChange={(open) => setSnoozeOpenId(open ? entry.id : null)}
                        onPick={(until) => attention.snooze(entry, until)}
                      />
                      <Button
                        className="pill pill-quiet pill-small lg-action-btn"
                        aria-label={`Dismiss ${entry.title}`}
                        onClick={() => attention.dismiss(entry)}
                      >
                        Dismiss
                      </Button>
                    </div>
                  )}
                </div>
              </article>
            )
          })
        )}

        {hasNextPage && (
          <div className="sr-load-more">
            <Button
              className="pill pill-quiet pill-small"
              disabled={isFetchingNextPage}
              onClick={() => fetchNextPage()}
            >
              {isFetchingNextPage ? 'Loading…' : 'Load more'}
            </Button>
          </div>
        )}
      </section>
    </main>
  )
}
