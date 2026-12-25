// Command palette (⌘K): results on the left, a preview of the highlighted one on the right.

import { useNavigate } from '@tanstack/react-router'
import { Button } from '../design-system/primitives/Button/Button'
import {
  Command,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandItemIcon,
  CommandList,
} from '@ui-sdk/react/command'
import { Dialog, DialogBackdrop, DialogCloseButton, DialogContent, DialogTitle } from '../design-system/primitives/Dialog/Dialog'
import { useEffect, useMemo, useState, type ReactNode } from 'react'

import type { Agent, Entry, Label } from '../lib/api'
import { PHONE } from '../lib/breakpoints'
import { ago, authorName, excerpt, when } from '../lib/format'
import { MOD } from '../lib/keyboard'
import { setNavList } from '../lib/nav-list'
import { useHome, useLabels, useSearch } from '../lib/queries'
import { useCopyReference } from '../lib/reference'
import { AgentsIcon, Bell, Calendar, CompassIcon, Desk, Hash, LinkIcon, Plus, Search, Sliders } from '../design-system/icons/Icons'
import { Eyebrow } from '../design-system/primitives/Eyebrow/Eyebrow'
import { Kbd } from '../design-system/primitives/Kbd/Kbd'
import { AgentDot, AuthorMark } from './AuthorMark'

type Props = {
  open: boolean
  onClose: () => void
  onCapture: () => void
  onPreferences: () => void
}

type Action = {
  id: string
  title: string
  description: string
  keywords: string[]
  shortcut?: string
  icon: ReactNode
  destination: string
}

const ACTIONS: Action[] = [
  {
    id: 'capture',
    title: 'Write something down',
    description: 'Open quick capture to file a note or task onto Today.',
    keywords: ['new', 'create', 'capture', 'note', 'task', 'add'],
    shortcut: 'N',
    icon: <Plus size={14} />,
    destination: 'Quick capture',
  },
  {
    id: 'connect-chat',
    title: 'Connect a chat app',
    description: 'Add Sidenote to Gemini, ChatGPT or Claude as an MCP connector.',
    keywords: ['mcp', 'gemini', 'chatgpt', 'claude', 'connector', 'connect', 'agent', 'chat'],
    icon: <AgentsIcon size={14} />,
    destination: '/agents',
  },
  {
    id: 'today',
    title: 'Today',
    description: 'The live feed of dispatches, asks, and open tasks.',
    keywords: ['desk', 'home', 'feed', 'inbox'],
    icon: <Desk size={14} />,
    destination: '/',
  },
  {
    id: 'days',
    title: 'Days',
    description: 'The daily journal and the monthly activity calendar.',
    keywords: ['ledger', 'calendar', 'history', 'journal'],
    icon: <Calendar size={14} />,
    destination: '/days',
  },
  {
    id: 'context',
    title: 'Context',
    description: 'What you’re working on and thinking about, for your agents.',
    keywords: ['priorities', 'goals', 'projects', 'focus', 'worries', 'direction', 'preferences'],
    icon: <CompassIcon size={14} />,
    destination: '/context',
  },
  {
    id: 'agents',
    title: 'Agents',
    description: 'Who writes here: schedules, status, tokens, and setup.',
    keywords: ['connections', 'correspondents', 'bots', 'tokens', 'roster'],
    icon: <AgentsIcon size={14} />,
    destination: '/agents',
  },
  {
    id: 'destinations',
    title: 'Destinations',
    description: 'Where entries reach you outside the app: devices and the ticket printer.',
    keywords: ['connections', 'push', 'notifications', 'devices', 'printer', 'tickets'],
    icon: <Bell size={14} />,
    destination: '/destinations',
  },
  {
    id: 'search',
    title: 'Full archive & search',
    description: 'Filter every entry by text, kind, label, or correspondent.',
    keywords: ['archive', 'find', 'filter', 'catalog'],
    icon: <Search size={14} />,
    destination: '/search',
  },
  {
    id: 'labels',
    title: 'Manage labels',
    description: 'Rename or merge #labels across the archive.',
    keywords: ['tags', 'hash', 'rename', 'merge'],
    icon: <Hash size={14} />,
    destination: '/labels',
  },
  {
    id: 'prefs',
    title: 'Preferences & push notifications',
    description: 'Appearance, urgent push devices, timezone, and session.',
    keywords: ['settings', 'theme', 'dark', 'light', 'notifications', 'push'],
    icon: <Sliders size={14} />,
    destination: 'Preferences',
  },
]

const FULL_SEARCH = 'search-archive'

type Preview =
  | { kind: 'entry'; entry: Entry }
  | { kind: 'label'; label: Label; entries: Entry[] }
  | { kind: 'agent'; agent: Agent; entries: Entry[] }
  | { kind: 'action'; action: Action }
  | { kind: 'search'; query: string }

export function CommandPalette({ open, onClose, onCapture, onPreferences }: Props) {
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [debounced, setDebounced] = useState('')
  const [highlighted, setHighlighted] = useState<string | null>(null)
  const copyReference = useCopyReference()

  useEffect(() => {
    if (!open) return
    setQuery('')
    setDebounced('')
    setHighlighted(null)
  }, [open])

  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(query.trim()), 140)
    return () => window.clearTimeout(t)
  }, [query])

  const { data: results, isFetching } = useSearch(debounced ? { q: debounced } : {})
  const { data: allLabels } = useLabels()
  const { data: home } = useHome()

  const q = query.trim().toLowerCase()
  const bare = q.replace(/^[#@]/, '')
  const found = results ?? []
  const entries = found.slice(0, debounced ? 8 : 5)
  const actions = q
    ? ACTIONS.filter(
        (a) =>
          a.title.toLowerCase().includes(q) ||
          a.description.toLowerCase().includes(q) ||
          a.keywords.some((k) => k.includes(q)),
      )
    : ACTIONS
  const labels = (allLabels ?? []).filter((l) => l.name.toLowerCase().includes(bare)).slice(0, 6)
  const agents = (home?.agents ?? [])
    .filter((a) => a.name.toLowerCase().includes(bare) || a.description.toLowerCase().includes(bare))
    .slice(0, 5)

  // autoHighlight picks the first command without reporting it, so an unreported highlight means the first one.
  const values = [
    ...entries.map((e) => `entry:${e.id}`),
    ...actions.map((a) => a.id),
    ...labels.map((l) => `label:${l.name}`),
    ...agents.map((a) => `agent:${a.name}`),
    ...(debounced ? [FULL_SEARCH] : []),
  ]
  const current = highlighted && values.includes(highlighted) ? highlighted : (values[0] ?? null)

  const preview = useMemo<Preview | null>(() => {
    if (!current) return null
    const [kind, ...rest] = current.split(':')
    const key = rest.join(':')
    if (current === FULL_SEARCH) return { kind: 'search', query: debounced }
    if (kind === 'entry') {
      const entry = found.find((e) => String(e.id) === key)
      return entry ? { kind: 'entry', entry } : null
    }
    if (kind === 'label') {
      const label = allLabels?.find((l) => l.name === key)
      return label
        ? { kind: 'label', label, entries: found.filter((e) => e.labels.includes(key)).slice(0, 4) }
        : null
    }
    if (kind === 'agent') {
      const agent = home?.agents.find((a) => a.name === key)
      return agent
        ? {
            kind: 'agent',
            agent,
            entries: found.filter((e) => e.author.kind === 'agent' && e.author.name === key).slice(0, 4),
          }
        : null
    }
    const action = ACTIONS.find((a) => a.id === current)
    return action ? { kind: 'action', action } : null
  }, [current, debounced, found, allLabels, home?.agents])

  function copy(entry: Entry) {
    onClose()
    copyReference(entry)
  }

  function run(value: string, event?: Event) {
    const [kind, ...rest] = value.split(':')
    const key = rest.join(':')
    if (kind === 'entry' && event instanceof KeyboardEvent && (event.metaKey || event.ctrlKey)) {
      const entry = found.find((e) => String(e.id) === key)
      if (entry) return copy(entry)
    }
    onClose()
    if (value === FULL_SEARCH) return navigate({ to: '/search', search: { q: debounced } })
    if (kind === 'entry') {
      setNavList(entries.map((e) => e.id), debounced ? 'Search' : 'Recent')
      return navigate({ to: '/entries/$id', params: { id: key } })
    }
    if (kind === 'label') return navigate({ to: '/', search: { label: key } })
    if (kind === 'agent') return navigate({ to: '/search', search: { author: key } })
    switch (value) {
      case 'capture':
        return onCapture()
      case 'prefs':
        return onPreferences()
      case 'today':
        return navigate({ to: '/' })
      case 'days':
        return navigate({ to: '/days' })
      case 'context':
        return navigate({ to: '/context' })
      case 'agents':
        return navigate({ to: '/agents' })
      case 'destinations':
        return navigate({ to: '/destinations' })
      case 'connect-chat':
        return navigate({ to: '/agents', search: { new: 'chat' } })
      case 'search':
        return navigate({ to: '/search' })
      case 'labels':
        return navigate({ to: '/labels' })
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogBackdrop />
      <DialogContent unstyled className="cp-shell" initialFocus=".cp-input">
        <DialogTitle className="visually-hidden">Command palette</DialogTitle>
        <Command
          filter={false}
          autoHighlight
          loop
          onValueChange={setHighlighted}
          query={query}
          onQueryChange={(next, details) => {
            // One Escape closes the palette, as its footer says, instead of clearing the query first.
            if (details.reason === 'escape-key') {
              details.cancel()
              onClose()
              return
            }
            setQuery(next)
            setHighlighted(null)
          }}
          onAction={(value, details) => run(value, details.event)}
          status={isFetching && debounced ? 'loading' : 'idle'}
        >
          <div className="cp-head">
            <span className="cp-search-glyph" aria-hidden="true">
              <Search size={15} />
            </span>
            <CommandInput
              className="cp-input"
              enterKeyHint="search"
              aria-label="Search entries, labels, correspondents, and actions"
              placeholder={
                // A phone-width field truncates the long hint mid-word.
                window.matchMedia(PHONE).matches
                  ? 'Search or jump…'
                  : 'Search entries, #labels, @agents, or jump anywhere…'
              }
            />
            {query && (
              <Button variant="quiet" tone="muted" size="sm" voice="label" aria-label="Clear search" onClick={() => {
                  setQuery('')
                  setHighlighted(null)
                }}>
                Clear
              </Button>
            )}
            <DialogCloseButton aria-label="Close palette" />
          </div>

          <div className="cp-split">
            <CommandList className="cp-list">
              {entries.length > 0 && (
                <CommandGroup>
                  <CommandGroupLabel className="cp-group-label" render={<Eyebrow render={<div />} />}>
                    {debounced ? 'Matching entries' : 'Recent entries'}
                  </CommandGroupLabel>
                  {entries.map((entry) => (
                    <CommandItem key={entry.id} value={`entry:${entry.id}`} label={entry.title} className="cp-row">
                      <AuthorMark author={entry.author} />
                      <span className="cp-row-title">
                        <Match text={entry.title} query={query} />
                      </span>
                      <span className="cp-row-meta">{when(entry.surfaced_at)}</span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}

              {actions.length > 0 && (
                <CommandGroup>
                  <CommandGroupLabel className="cp-group-label" render={<Eyebrow render={<div />} />}>Go to</CommandGroupLabel>
                  {actions.map((action) => (
                    <CommandItem key={action.id} value={action.id} label={action.title} className="cp-row">
                      <CommandItemIcon className="cp-row-icon">{action.icon}</CommandItemIcon>
                      <span className="cp-row-title">
                        <Match text={action.title} query={query} />
                      </span>
                      {action.shortcut && <Kbd >{action.shortcut}</Kbd>}
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}

              {labels.length > 0 && (
                <CommandGroup>
                  <CommandGroupLabel className="cp-group-label" render={<Eyebrow render={<div />} />}>Labels</CommandGroupLabel>
                  {labels.map((label) => (
                    <CommandItem key={label.id} value={`label:${label.name}`} label={`#${label.name}`} className="cp-row">
                      <CommandItemIcon className="cp-row-icon">
                        <Hash size={13} />
                      </CommandItemIcon>
                      <span className="cp-row-title">
                        <Match text={`#${label.name}`} query={query} />
                      </span>
                      <span className="cp-row-meta">{label.count}</span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}

              {agents.length > 0 && (
                <CommandGroup>
                  <CommandGroupLabel className="cp-group-label" render={<Eyebrow render={<div />} />}>Correspondents</CommandGroupLabel>
                  {agents.map((agent) => (
                    <CommandItem key={agent.id} value={`agent:${agent.name}`} label={agent.name} className="cp-row">
                      <AgentDot agent={agent} />
                      <span className="cp-row-title">
                        <Match text={agent.name} query={query} />
                      </span>
                      <span className="cp-row-meta" data-quiet={agent.quiet || undefined}>
                        {agent.quiet ? 'missed' : 'active'}
                      </span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}

              {debounced && (
                <CommandGroup>
                  <CommandItem value={FULL_SEARCH} label={`Search archive for ${debounced}`} className="cp-row">
                    <CommandItemIcon className="cp-row-icon">
                      <Search size={13} />
                    </CommandItemIcon>
                    <span className="cp-row-title">Search archive for “{debounced}”</span>
                  </CommandItem>
                </CommandGroup>
              )}
            </CommandList>

            <aside className="cp-preview" aria-label="Preview">
              <PreviewPane preview={preview} onCopy={copy} />
            </aside>
          </div>

          <div className="cp-foot">
            <div className="cp-foot-keys">
              <span>
                <Kbd >↑</Kbd>
                <Kbd >↓</Kbd> inspect
              </span>
              <span>
                <Kbd >↵</Kbd> open
              </span>
              {preview?.kind === 'entry' && (
                <span className="cp-foot-copy">
                  <Kbd >{MOD}↵</Kbd> copy reference
                </span>
              )}
              <span>
                <Kbd >Esc</Kbd> close
              </span>
            </div>
            <span className="cp-foot-count" role="status" aria-live="polite">
              {isFetching && debounced
                ? 'Searching…'
                : debounced
                  ? `${found.length} ${found.length === 1 ? 'entry' : 'entries'}`
                  : 'Recent'}
            </span>
          </div>
        </Command>
      </DialogContent>
    </Dialog>
  )
}

function PreviewPane({ preview, onCopy }: { preview: Preview | null; onCopy: (entry: Entry) => void }) {
  if (!preview) {
    return (
      <div className="cp-pane cp-pane-empty">
        <p className="cp-excerpt">Move through results to see an entry, label, or correspondent before opening it.</p>
      </div>
    )
  }

  switch (preview.kind) {
    case 'entry': {
      const { entry } = preview
      const tag = statusTag(entry)
      return (
        <div className="cp-pane">
          <div className="cp-eyebrow">
            <Eyebrow render={<span />}>
              <span data-tone={tag.tone}>{tag.label}</span>
            </Eyebrow>
            <Eyebrow render={<span />}>{when(entry.surfaced_at)}</Eyebrow>
          </div>
          <h3 className="cp-heading">{entry.title}</h3>
          <div className="cp-byline">
            <AuthorMark author={entry.author} />
            <span>{authorName(entry.author)}</span>
            {entry.labels.slice(0, 3).map((l) => (
              <span key={l} className="cp-chip">
                #{l}
              </span>
            ))}
          </div>
          {excerpt(entry) && <p className="cp-excerpt">{excerpt(entry)}</p>}
          <div className="cp-pane-foot">
            <Button
              size="sm" voice="label" className="cp-copy-ref"
              aria-label={`Copy a reference to entry #${entry.id} for an agent`}
              onClick={() => onCopy(entry)}
            >
              <LinkIcon size={12} />
              <span>Copy reference</span>
            </Button>
            <span>
              <Kbd >↵</Kbd> Open entry
            </span>
          </div>
        </div>
      )
    }
    case 'label':
      return (
        <div className="cp-pane">
          <div className="cp-eyebrow">
            <Eyebrow render={<span />}>Label</Eyebrow>
            <Eyebrow render={<span />}>
              {preview.label.count} {preview.label.count === 1 ? 'entry' : 'entries'}
            </Eyebrow>
          </div>
          <h3 className="cp-heading">#{preview.label.name}</h3>
          {preview.entries.length > 0 ? (
            <MiniList entries={preview.entries} />
          ) : (
            <p className="cp-excerpt">Filter Today to entries carrying #{preview.label.name}.</p>
          )}
          <PaneFoot left="Filter Today" right="Apply label" />
        </div>
      )
    case 'agent':
      return (
        <div className="cp-pane">
          <div className="cp-eyebrow">
            <Eyebrow render={<span />}>Correspondent</Eyebrow>
            <Eyebrow render={<span />}>
              <span data-tone={preview.agent.quiet ? 'asking' : undefined}>{preview.agent.quiet ? 'Missed' : 'Active'}</span>
            </Eyebrow>
          </div>
          <div className="cp-agent-head">
            <AgentDot agent={preview.agent} />
            <h3 className="cp-heading">{preview.agent.name}</h3>
          </div>
          {preview.agent.description && (
            <p className="cp-excerpt" dir="auto">
              {preview.agent.description}
            </p>
          )}
          <p className="cp-excerpt">Last dispatch {ago(preview.agent.last_seen_at)}.</p>
          {preview.entries.length > 0 && <MiniList entries={preview.entries} />}
          <PaneFoot left="Archive filter" right="View dispatches" />
        </div>
      )
    case 'action':
      return (
        <div className="cp-pane">
          <div className="cp-eyebrow">
            <Eyebrow render={<span />}>Command</Eyebrow>
            <Eyebrow render={<span />}>{preview.action.destination}</Eyebrow>
          </div>
          <h3 className="cp-heading">{preview.action.title}</h3>
          <p className="cp-excerpt">{preview.action.description}</p>
          <PaneFoot left={preview.action.shortcut ? `Shortcut ${preview.action.shortcut}` : ''} right="Run" />
        </div>
      )
    case 'search':
      return (
        <div className="cp-pane">
          <div className="cp-eyebrow">
            <Eyebrow render={<span />}>Full archive</Eyebrow>
            <Eyebrow render={<span />}>/search</Eyebrow>
          </div>
          <h3 className="cp-heading">“{preview.query}”</h3>
          <p className="cp-excerpt">
            Open the archive with this query to filter by kind, label, or correspondent and act on tasks inline.
          </p>
          <PaneFoot left="Archive" right="Search archive" />
        </div>
      )
  }
}

function MiniList({ entries }: { entries: Entry[] }) {
  return (
    <ul className="cp-mini-list">
      {entries.map((e) => (
        <li key={e.id} className="cp-mini-item">
          <span className="cp-mini-title">{e.title}</span>
          <span className="cp-mini-time">{when(e.surfaced_at)}</span>
        </li>
      ))}
    </ul>
  )
}

function PaneFoot({ left, right }: { left: string; right: string }) {
  return (
    <div className="cp-pane-foot">
      <span>{left}</span>
      <span>
        <Kbd >↵</Kbd> {right}
      </span>
    </div>
  )
}

function statusTag(e: Entry): { label: string; tone?: 'urgent' | 'asking' | 'done' } {
  if (e.asking && e.attention === 'urgent') return { label: 'Urgent', tone: 'urgent' }
  if (e.asking) return { label: 'Asking', tone: 'asking' }
  if (e.done_at) return { label: 'Done', tone: 'done' }
  return { label: e.kind === 'task' ? 'Task' : 'Note' }
}

function Match({ text, query }: { text: string; query: string }) {
  const needle = query.trim().replace(/^[#@]/, '')
  const at = needle ? text.toLowerCase().indexOf(needle.toLowerCase()) : -1
  if (at === -1) return <>{text}</>
  return (
    <>
      {text.slice(0, at)}
      <mark className="cp-mark">{text.slice(at, at + needle.length)}</mark>
      {text.slice(at + needle.length)}
    </>
  )
}
