import { useQueryClient } from '@tanstack/react-query'
import { createFileRoute, Link, useNavigate, useRouter } from '@tanstack/react-router'
import { Button } from '@ui-sdk/react/button'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuItemIcon,
  MenuSeparator,
  MenuTrigger,
} from '@ui-sdk/react/menu'
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from '@ui-sdk/react/popover'
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from '@ui-sdk/react/segmented-control'
import { Tabs, TabsIndicator, TabsList, TabsPanel, TabsTab } from '@ui-sdk/react/tabs'
import { Textarea } from '@ui-sdk/react/textarea'
import { useEffect, useMemo, useRef, useState } from 'react'

import {
  Back,
  Calendar,
  Check,
  ListIcon,
  MailUnreadIcon,
  MoreIcon,
  Pencil,
  SidebarIcon,
  TrashIcon,
  UndoIcon,
} from '../components/Icons'
import { prepareProse, Prose, type TocHeading } from '../components/Prose'
import { SnoozePopover } from '../components/SnoozePopover'
import { useToast } from '../components/Toast'
import { useAttention } from '../lib/actions'
import { api, type Entry, type EntryDetail } from '../lib/api'
import { authorColor, authorName, describe, due, formatCount, revertable, time, when } from '../lib/format'
import { useKeys } from '../lib/keyboard'
import { applyEntry, keys, useAddNote, useDelete, useEntry, useEntryAction, useHistory } from '../lib/queries'
import { useShell } from './__root'

export const Route = createFileRoute('/entries/$id')({ component: EntryScreen })

type ReaderWidth = 'normal' | 'wide'
type ReaderSize = 'sm' | 'md' | 'lg'
type ReaderFont = 'serif' | 'sans'

interface ReaderPrefs {
  width: ReaderWidth
  size: ReaderSize
  font: ReaderFont
}

const READER_KEY = 'sidenote.reader'
const DEFAULT_PREFS: ReaderPrefs = { width: 'normal', size: 'md', font: 'serif' }

function loadReaderPrefs(): ReaderPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(READER_KEY) ?? 'null') as Partial<ReaderPrefs> | null
    if (!raw) return DEFAULT_PREFS
    return {
      width: raw.width === 'wide' ? 'wide' : 'normal',
      size: raw.size === 'sm' || raw.size === 'lg' ? raw.size : 'md',
      font: raw.font === 'sans' ? 'sans' : 'serif',
    }
  } catch {
    return DEFAULT_PREFS
  }
}

function saveReaderPrefs(prefs: ReaderPrefs) {
  try {
    localStorage.setItem(READER_KEY, JSON.stringify(prefs))
  } catch {
    // ignore storage failures in private browsing
  }
}

function stateBadge(entry: EntryDetail): { label: string; level?: 'normal' | 'urgent' | 'done' } | null {
  if (entry.kind === 'task' && entry.done_at) return { label: 'Done', level: 'done' }
  if (entry.asking) {
    return {
      label: entry.attention === 'urgent' ? 'Urgent' : 'Needs you',
      level: entry.attention === 'urgent' ? 'urgent' : 'normal',
    }
  }
  if (entry.snoozed_until) return { label: `Snoozed until ${when(entry.snoozed_until)}` }
  if (entry.dismissed_at) return { label: 'Dismissed' }
  return null
}

function EntryScreen() {
  const id = Number(Route.useParams().id)
  const { data: entry, isPending, error } = useEntry(id)
  const router = useRouter()
  const navigate = useNavigate()
  const back = () => (window.history.length > 1 ? router.history.back() : navigate({ to: '/' }))

  useKeys({ Escape: back, u: back })

  if (isPending) return <main className="lg-loading" aria-busy="true" />
  if (error) {
    return (
      <main className="en-error">
        <p className="quiet">
          {error.message === 'not found' ? "This entry doesn't exist, or it was deleted." : error.message}
        </p>
        <Link to="/" className="pill">
          Back to Today
        </Link>
      </main>
    )
  }

  return <DossierReader key={entry.id} entry={entry} onBack={back} />
}

function DossierReader({ entry, onBack }: { entry: EntryDetail; onBack: () => void }) {
  const shell = useShell()
  const attention = useAttention()
  const action = useEntryAction()
  const remove = useDelete()
  const addNote = useAddNote(entry.id)
  // Only the note just saved animates in; the ones already there render settled.
  const [newNoteId, setNewNoteId] = useState<number | null>(null)
  const { data: events = [] } = useHistory(entry.id)
  const client = useQueryClient()
  const toast = useToast()
  const navigate = useNavigate()

  const { html: preparedHtml, headings } = useMemo(() => prepareProse(entry.body_html), [entry.body_html])
  const hasToc = headings.length >= 2

  const [before] = useState(() => ({ readAt: entry.read_at, edited: entry.edited_since_read }))
  const [showChanges, setShowChanges] = useState(false)
  const [prefs, setPrefs] = useState<ReaderPrefs>(loadReaderPrefs)
  const [sideTab, setSideTab] = useState<'outline' | 'margin' | 'history'>(() =>
    hasToc && entry.notes.length === 0 ? 'outline' : 'margin',
  )
  const [instantTab, setInstantTab] = useState(false)
  const [mobileView, setMobileView] = useState<'brief' | 'margin' | 'history'>('brief')
  const [snoozeOpen, setSnoozeOpen] = useState(false)
  const [tocPopoverOpen, setTocPopoverOpen] = useState(false)
  const [activeHeading, setActiveHeading] = useState<string | null>(() => headings[0]?.id ?? null)
  const [draft, setDraft] = useState('')

  const mainRef = useRef<HTMLElement>(null)
  const noteRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    const unreadAgentEntry = entry.author.kind !== 'owner' && (!entry.read_at || entry.edited_since_read)
    if (unreadAgentEntry) action.mutate({ kind: 'read', id: entry.id })
    // Once per entry open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry.id])

  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 })
  }, [entry.id])

  useEffect(() => {
    if (!hasToc || !mainRef.current) return
    const root = mainRef.current
    const els = headings
      .map((h) => root.querySelector<HTMLElement>(`#${CSS.escape(h.id)}`))
      .filter((el): el is HTMLElement => !!el)
    if (!els.length) return

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.find((e) => e.isIntersecting)
        if (visible?.target.id) setActiveHeading(visible.target.id)
      },
      { root, rootMargin: '-12% 0px -72% 0px', threshold: 0 },
    )
    els.forEach((el) => observer.observe(el))
    return () => observer.disconnect()
  }, [hasToc, headings, preparedHtml])

  const effectiveSideTab = sideTab === 'outline' && !hasToc ? 'margin' : sideTab

  useKeys({
    n: () => {
      setInstantTab(true)
      setSideTab('margin')
      setMobileView('margin')
      window.requestAnimationFrame(() => noteRef.current?.focus())
    },
    h: () => {
      setInstantTab(true)
      setSideTab('history')
      setMobileView('history')
    },
    o: () => {
      if (hasToc) {
        setInstantTab(true)
        setSideTab('outline')
      }
    },
    s: () => setSnoozeOpen((v) => !v),
  })

  function updatePrefs(patch: Partial<ReaderPrefs>) {
    setPrefs((prev) => {
      const next = { ...prev, ...patch }
      saveReaderPrefs(next)
      return next
    })
  }

  function jumpToHeading(id: string) {
    setActiveHeading(id)
    setMobileView('brief')
    setTocPopoverOpen(false)
    window.requestAnimationFrame(() => {
      const target = mainRef.current?.querySelector<HTMLElement>(`#${CSS.escape(id)}`)
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      target?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
    })
  }

  function submitNote(value?: string) {
    const body = (value ?? draft).trim()
    if (!body || addNote.isPending) return
    addNote.mutate(body, {
      onSuccess: (note) => {
        setDraft('')
        setNewNoteId(note.id)
      },
      onError: (e) => toast({ message: e.message }),
    })
  }

  function handleDelete() {
    remove.mutate(entry.id, {
      onSuccess: () => {
        navigate({ to: '/' })
        toast({
          message: 'Deleted',
          undo: () =>
            api<Entry>('POST', `/entries/${entry.id}/restore`).then((restored) => {
              applyEntry(client, restored)
              client.invalidateQueries({ queryKey: keys.home })
            }),
        })
      },
      onError: (e) => toast({ message: e.message }),
    })
  }

  const badge = stateBadge(entry)
  const dueInfo = entry.due_on ? due(entry.due_on) : null
  const unreadEditsCount = before.readAt
    ? events.filter((e) => e.actor.kind === 'agent' && e.at > before.readAt!).length
    : 0
  const hasMobileExtraDetails = entry.labels.length > 0 || !!entry.key || !!entry.snoozed_until

  return (
    <main className="en-root" data-mobile-view={mobileView}>
      <header className="lg-bar en-bar">
        <div className="lg-bar-left en-bar-left">
          {shell.collapsed && (
            <Button
              className="icon-btn lg-bar-expand"
              aria-label="Expand sidebar"
              title="Expand sidebar ([)"
              onClick={shell.toggleSidebar}
            >
              <SidebarIcon size={15} />
            </Button>
          )}
          <Button className="en-back-btn" onClick={onBack}>
            <Back />
            <span>Back</span>
          </Button>
          <span className="en-bar-sep" aria-hidden="true">/</span>
          <span className="en-bar-id" title={entry.key ? `#${entry.id} · ${entry.key}` : `#${entry.id}`}>
            #{entry.id}
            {entry.key ? ` · ${entry.key}` : ''}
          </span>
        </div>

        <div className="lg-bar-right en-bar-actions">
          <ReaderPrefsPopover prefs={prefs} onChange={updatePrefs} />

          {entry.kind === 'task' && (
            <Button
              className="pill pill-small en-action-btn"
              data-done={entry.done_at ? true : undefined}
              onClick={() => attention.setDone(entry, !entry.done_at)}
            >
              <Check size={12} />
              <span>{entry.done_at ? 'Reopen' : 'Done'}</span>
            </Button>
          )}

          <SnoozePopover
            entryTitle={entry.title}
            size="sm"
            align="end"
            open={snoozeOpen}
            onOpenChange={setSnoozeOpen}
            onPick={(until) => attention.snooze(entry, until)}
          />

          {entry.asking && (
            <Button
              className="pill pill-quiet pill-small en-action-btn en-hide-mobile"
              onClick={() => attention.dismiss(entry)}
            >
              Dismiss
            </Button>
          )}

          <Menu
            presentation="auto"
            onAction={(val) => {
              if (val === 'dismiss') attention.dismiss(entry)
              if (val === 'unread') {
                action.mutate(
                  { kind: 'unread', id: entry.id },
                  { onSuccess: () => toast({ message: 'Marked unread' }) },
                )
              }
              if (val === 'delete') handleDelete()
            }}
          >
            <MenuTrigger className="icon-btn" aria-label="More entry actions">
              <MoreIcon size={16} />
            </MenuTrigger>
            <MenuContent side="bottom" align="end" sideOffset={6} className="en-menu">
              {entry.asking && (
                <MenuItem value="dismiss" className="en-menu-item en-only-mobile-item">
                  <span>Dismiss</span>
                </MenuItem>
              )}
              {entry.author.kind !== 'owner' && entry.read_at && (
                <>
                  <MenuItem value="unread" className="en-menu-item">
                    <MenuItemIcon>
                      <MailUnreadIcon size={14} />
                    </MenuItemIcon>
                    <span>Mark unread</span>
                  </MenuItem>
                  <MenuSeparator className="en-menu-sep" />
                </>
              )}
              <MenuItem value="delete" destructive className="en-menu-item en-menu-danger">
                <MenuItemIcon>
                  <TrashIcon size={14} />
                </MenuItemIcon>
                <span>Delete entry</span>
              </MenuItem>
            </MenuContent>
          </Menu>
        </div>
      </header>

      <section className="en-prop-strip" aria-label="Entry properties">
        <div className="en-prop">
          <span className="en-prop-k">From</span>
          <span className="en-prop-v">
            <span className="dot" style={{ background: authorColor(entry.author) }} aria-hidden="true" />
            <span className="en-prop-author" title={authorName(entry.author)}>
              {authorName(entry.author)}
            </span>
          </span>
        </div>

        <div className="en-prop">
          <span className="en-prop-k">Status</span>
          <span className="en-prop-v">
            {badge ? (
              <span className="en-badge" data-level={badge.level}>
                {badge.label}
              </span>
            ) : (
              <span className="en-meta-quiet">{entry.kind}</span>
            )}
          </span>
        </div>

        {dueInfo && (
          <div className="en-prop">
            <span className="en-prop-k">Due</span>
            <span className="en-prop-v en-prop-due" data-late={dueInfo.late || undefined}>
              <Calendar size={12} />
              <span>{dueInfo.label}</span>
            </span>
          </div>
        )}

        <div className="en-prop">
          <span className="en-prop-k">Updated</span>
          <time className="en-prop-v en-meta-mono">{when(entry.updated_at)}</time>
        </div>

        {entry.labels.length > 0 && (
          <div className="en-prop en-prop-labels">
            <span className="en-prop-k">Labels</span>
            <span className="en-prop-v en-labels">
              {entry.labels.slice(0, 5).map((l) => (
                <Link key={l} to="/search" search={{ label: l }} className="en-label-link" title={`#${l}`}>
                  <span className="en-label-text">#{l}</span>
                </Link>
              ))}
              {entry.labels.length > 5 && (
                <span
                  className="en-label-more"
                  title={entry.labels
                    .slice(5)
                    .map((l) => `#${l}`)
                    .join(', ')}
                >
                  +{formatCount(entry.labels.length - 5)}
                </span>
              )}
            </span>
          </div>
        )}
      </section>

      <div className="lg-mobile-switch-wrap">
        <SegmentedControl
          aria-label="Entry sections"
          className="lg-mobile-switch en-mobile-switch"
          value={mobileView}
          onValueChange={(val) => {
            if (val === 'brief' || val === 'margin' || val === 'history') {
              setMobileView(val)
              if (val === 'margin' || val === 'history') setSideTab(val)
            }
          }}
        >
          <SegmentedControlIndicator className="lg-mobile-switch-ind" />
          <SegmentedControlItem value="brief" className="lg-mobile-switch-item">
            Brief
          </SegmentedControlItem>
          <SegmentedControlItem value="margin" className="lg-mobile-switch-item">
            Margin{entry.notes.length > 0 ? ` · ${formatCount(entry.notes.length)}` : ''}
          </SegmentedControlItem>
          <SegmentedControlItem value="history" className="lg-mobile-switch-item">
            History{events.length > 0 ? ` · ${formatCount(events.length)}` : ''}
          </SegmentedControlItem>
        </SegmentedControl>
      </div>

      <div className="en-split">
        <article
          ref={mainRef}
          className="en-main"
          data-width={prefs.width}
          data-size={prefs.size}
          data-font={prefs.font}
        >
          <div className="en-measure">
            <div className="en-mobile-meta-wrap">
              <div className="en-mobile-meta-row">
                <span className="dot" style={{ background: authorColor(entry.author) }} aria-hidden="true" />
                <span className="en-mobile-author" title={authorName(entry.author)}>
                  {authorName(entry.author)}
                </span>
                {badge && (
                  <span className="en-badge" data-level={badge.level}>
                    {badge.label}
                  </span>
                )}
                {dueInfo && (
                  <span className="en-mobile-due" data-late={dueInfo.late || undefined}>
                    {dueInfo.label}
                  </span>
                )}
                <time className="en-meta-mono en-mobile-time">{when(entry.updated_at)}</time>
              </div>

              {(hasToc || hasMobileExtraDetails) && (
                <div className="en-mobile-tools">
                  {hasToc && (
                    <Popover open={tocPopoverOpen} onOpenChange={setTocPopoverOpen} presentation="auto">
                      <PopoverTrigger className="en-mobile-tool-btn">
                        <ListIcon size={13} />
                        <span>Contents</span>
                      </PopoverTrigger>
                      <PopoverContent side="bottom" align="start" sideOffset={6} className="en-toc-popover">
                        <PopoverTitle className="en-popover-title">On this page</PopoverTitle>
                        <TocList headings={headings} activeId={activeHeading} onJump={jumpToHeading} />
                      </PopoverContent>
                    </Popover>
                  )}

                  {hasMobileExtraDetails && (
                    <Collapsible className="en-mobile-details">
                      <CollapsibleTrigger className="en-mobile-tool-btn">
                        {(s) => (s.open ? 'Hide details' : 'Details')}
                      </CollapsibleTrigger>
                      <CollapsiblePanel className="en-mobile-details-panel">
                        <div className="en-mobile-details-body">
                          {entry.labels.length > 0 && (
                            <div className="en-labels">
                              {entry.labels.map((l) => (
                                <Link key={l} to="/search" search={{ label: l }} className="en-label-link" title={`#${l}`}>
                                  <span className="en-label-text">#{l}</span>
                                </Link>
                              ))}
                            </div>
                          )}
                          {entry.key && (
                            <div className="en-mobile-detail-kv">
                              <span className="en-prop-k">Key</span>
                              <code className="en-mobile-key">{entry.key}</code>
                            </div>
                          )}
                        </div>
                      </CollapsiblePanel>
                    </Collapsible>
                  )}
                </div>
              )}
            </div>

            <div className="en-title-row">
              {entry.kind === 'task' && (
                <Checkbox
                  className="lg-check en-title-check"
                  checked={!!entry.done_at}
                  aria-label={entry.done_at ? `Reopen ${entry.title}` : `Complete ${entry.title}`}
                  onCheckedChange={() => attention.setDone(entry, !entry.done_at)}
                >
                  <CheckboxIndicator className="lg-check-ind">
                    <Check size={10} />
                  </CheckboxIndicator>
                </Checkbox>
              )}
              <h1 className="en-title" data-done={entry.done_at ? true : undefined} dir="auto">
                {entry.title || 'Untitled'}
              </h1>
            </div>

            {before.edited && (
              <div className="en-edited-strip">
                <Pencil size={13} />
                <span className="en-edited-text">
                  {unreadEditsCount > 0
                    ? `${formatCount(unreadEditsCount)} agent ${unreadEditsCount === 1 ? 'edit' : 'edits'} since you read it.`
                    : 'Edited since you read it.'}
                </span>
                <Button
                  className="en-inline-action"
                  onClick={() => {
                    setShowChanges(true)
                    setSideTab('history')
                    setMobileView('history')
                  }}
                >
                  Inspect diff →
                </Button>
              </div>
            )}

            {entry.body.trim() ? (
              <div className="en-body">
                <Prose html={preparedHtml} prepared />
              </div>
            ) : (
              <p className="en-body-empty">No details written for this {entry.kind}.</p>
            )}
          </div>
        </article>

        <aside className="en-side" aria-label="Entry inspector">
          <Tabs
            className="en-tabs"
            value={effectiveSideTab}
            onValueChange={(val, details) => {
              if (val === 'outline' || val === 'margin' || val === 'history') {
                setInstantTab(details.source === 'keyboard')
                setSideTab(val)
              }
            }}
          >
            <TabsList
              aria-label="Inspector sections"
              className="en-tabs-list"
              data-count={hasToc ? 3 : 2}
            >
              {hasToc && (
                <TabsTab value="outline" className="en-tab">
                  <span>Outline</span>
                </TabsTab>
              )}
              <TabsTab value="margin" className="en-tab">
                <span>Margin</span>
                {entry.notes.length > 0 && <span className="en-tab-count">{formatCount(entry.notes.length)}</span>}
              </TabsTab>
              <TabsTab value="history" className="en-tab">
                <span>History</span>
                <span className="en-tab-count" data-highlight={unreadEditsCount > 0 || undefined}>
                  {formatCount(events.length)}
                </span>
              </TabsTab>
              <TabsIndicator className="en-tabs-indicator" data-instant={instantTab || undefined} />
            </TabsList>

            {hasToc && (
              <TabsPanel value="outline" className="en-tab-panel">
                <span className="en-toc-label">On this page</span>
                <TocList headings={headings} activeId={activeHeading} onJump={jumpToHeading} />
              </TabsPanel>
            )}

            <TabsPanel value="margin" keepMounted className="en-tab-panel">
              <div className="en-margin-list">
                {entry.notes.length === 0 ? (
                  <p className="en-rail-empty">
                    No margin notes yet. Only you write here — agents can read your notes, never reply.
                  </p>
                ) : (
                  entry.notes.map((n) => (
                    <div
                      key={n.id}
                      className="en-margin-item"
                      data-new={n.id === newNoteId || undefined}
                      // Settled once it lands, so showing the tab again doesn't replay it.
                      onTransitionEnd={n.id === newNoteId ? () => setNewNoteId(null) : undefined}
                    >
                      <Prose html={n.body_html} className="prose-note" />
                      <time className="en-margin-time">{time(n.created_at)}</time>
                    </div>
                  ))
                )}
              </div>

              <div className="en-composer">
                <Field>
                  <FieldLabel className="visually-hidden">Add a note in your margin</FieldLabel>
                  <Textarea
                    ref={noteRef}
                    className="en-textarea"
                    autoResize
                    rows={2}
                    value={draft}
                    onValueChange={setDraft}
                    submitShortcut="enter"
                    onSubmit={(val) => submitNote(val)}
                    placeholder="Add a note… (Enter to save)"
                  />
                </Field>
                <div className="en-composer-foot">
                  <span className="en-composer-help">Private · agents read, never reply</span>
                  <Button
                    className="pill pill-small pill-primary"
                    disabled={!draft.trim() || addNote.isPending}
                    onClick={() => submitNote()}
                  >
                    Save
                  </Button>
                </div>
              </div>
            </TabsPanel>

            <TabsPanel value="history" className="en-tab-panel">
              {before.edited && (
                <div className="en-diff-bar">
                  <span className="en-meta-quiet">Edits since last read</span>
                  <Button className="en-inline-action" onClick={() => setShowChanges((v) => !v)}>
                    {showChanges ? 'Hide diffs' : 'Show diffs'}
                  </Button>
                </div>
              )}

              {events.length === 0 ? (
                <p className="en-rail-empty">No history recorded yet.</p>
              ) : (
                <ol className="en-history-list">
                  {events.map((ev) => {
                    const isNew = !!(before.readAt && ev.actor.kind === 'agent' && ev.at > before.readAt)
                    return (
                      <li key={ev.id} className="en-history-item" data-new={(showChanges && isNew) || undefined}>
                        <div className="en-history-head">
                          <span className="dot" style={{ background: authorColor(ev.actor) }} aria-hidden="true" />
                          <span className="en-history-actor" title={authorName(ev.actor)}>
                            {authorName(ev.actor)}
                          </span>
                          <time className="en-history-time">{when(ev.at)}</time>
                        </div>
                        <div className="en-history-sub">
                          <p className="en-history-desc">{describe(ev)}</p>
                          {revertable(ev) && (
                            <Button
                              className="en-revert-btn"
                              aria-label={`Revert ${describe(ev)}`}
                              onClick={() =>
                                action.mutate(
                                  { kind: 'revert', id: entry.id, eventId: ev.id },
                                  {
                                    onSuccess: () => toast({ message: 'Reverted' }),
                                    onError: (err) => toast({ message: err.message }),
                                  },
                                )
                              }
                            >
                              <UndoIcon size={11} />
                              <span>Revert</span>
                            </Button>
                          )}
                        </div>
                        {showChanges && isNew && ev.before && <EventDiff before={ev.before} after={ev.after} />}
                      </li>
                    )
                  })}
                </ol>
              )}
            </TabsPanel>
          </Tabs>
        </aside>
      </div>
    </main>
  )
}

function ReaderPrefsPopover({
  prefs,
  onChange,
}: {
  prefs: ReaderPrefs
  onChange: (patch: Partial<ReaderPrefs>) => void
}) {
  return (
    <Popover presentation="auto">
      <PopoverTrigger className="en-reader-trigger" aria-label="Reading display options" title="Reading display">
        Aa
      </PopoverTrigger>
      <PopoverContent side="bottom" align="end" sideOffset={6} className="en-reader-popover">
        <PopoverTitle className="en-popover-title">Reading view</PopoverTitle>

        <div className="en-pref-group">
          <span className="en-pref-label">Width</span>
          <SegmentedControl
            aria-label="Reading width"
            className="en-pref-seg"
            value={prefs.width}
            onValueChange={(val) => {
              if (val === 'normal' || val === 'wide') onChange({ width: val })
            }}
          >
            <SegmentedControlIndicator className="en-pref-ind" />
            <SegmentedControlItem value="normal" className="en-pref-item">
              Normal
            </SegmentedControlItem>
            <SegmentedControlItem value="wide" className="en-pref-item">
              Wide
            </SegmentedControlItem>
          </SegmentedControl>
        </div>

        <div className="en-pref-group">
          <span className="en-pref-label">Text size</span>
          <SegmentedControl
            aria-label="Text size"
            className="en-pref-seg en-pref-seg-3"
            value={prefs.size}
            onValueChange={(val) => {
              if (val === 'sm' || val === 'md' || val === 'lg') onChange({ size: val })
            }}
          >
            <SegmentedControlIndicator className="en-pref-ind" />
            <SegmentedControlItem value="sm" className="en-pref-item">
              Compact
            </SegmentedControlItem>
            <SegmentedControlItem value="md" className="en-pref-item">
              Default
            </SegmentedControlItem>
            <SegmentedControlItem value="lg" className="en-pref-item">
              Large
            </SegmentedControlItem>
          </SegmentedControl>
        </div>

        <div className="en-pref-group">
          <span className="en-pref-label">Typeface</span>
          <SegmentedControl
            aria-label="Typeface"
            className="en-pref-seg"
            value={prefs.font}
            onValueChange={(val) => {
              if (val === 'serif' || val === 'sans') onChange({ font: val })
            }}
          >
            <SegmentedControlIndicator className="en-pref-ind" />
            <SegmentedControlItem value="serif" className="en-pref-item">
              Serif
            </SegmentedControlItem>
            <SegmentedControlItem value="sans" className="en-pref-item">
              Sans
            </SegmentedControlItem>
          </SegmentedControl>
        </div>
      </PopoverContent>
    </Popover>
  )
}

function TocList({
  headings,
  activeId,
  onJump,
}: {
  headings: TocHeading[]
  activeId: string | null
  onJump: (id: string) => void
}) {
  return (
    <nav aria-label="Table of contents">
      <ol className="en-toc-list">
        {headings.map((h) => (
          <li key={h.id} data-level={h.level}>
            <Button
              className="en-toc-link"
              data-active={activeId === h.id || undefined}
              onClick={() => onJump(h.id)}
              title={h.text}
            >
              <span className="en-toc-text" dir="auto">
                {h.text}
              </span>
            </Button>
          </li>
        ))}
      </ol>
    </nav>
  )
}

function EventDiff({
  before,
  after,
}: {
  before: Record<string, unknown>
  after: Record<string, unknown> | null
}) {
  const fields = ['title', 'body'].filter((f) => f in before)
  if (!fields.length) return null
  return (
    <div className="en-diff">
      {fields.map((f) => (
        <div key={f} className="en-diff-field">
          <span className="en-diff-name">{f}</span>
          <del className="en-diff-del">{String(before[f] ?? '')}</del>
          <ins className="en-diff-ins">{String(after?.[f] ?? '')}</ins>
        </div>
      ))}
    </div>
  )
}
