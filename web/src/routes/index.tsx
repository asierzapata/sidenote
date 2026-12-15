import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { Button as BaseButton } from '@ui-sdk/react/button'
import { Button } from '../design-system/primitives/Button/Button'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from '@ui-sdk/react/segmented-control'
import { Separator } from '@ui-sdk/react/separator'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { CaptureLine } from '../components/CaptureLine'
import { DuePopover } from '../components/DuePopover'
import { ArrowDown, Calendar, Check, Clock, Search, Sliders } from '../design-system/icons/Icons'
import { labelSearch, MobileLabelFilter } from '../components/LabelFilter'
import { SnoozePopover } from '../components/SnoozePopover'
import { useToast } from '../components/Toast'
import { useAttention } from '../lib/actions'
import { hasOpenOverlay } from '../lib/keyboard'
import { setNavList } from '../lib/nav-list'
import { useShell } from '../lib/shell'
import type { ContextItem, Entry } from '../lib/api'
import {
  askingLabel,
  authorColor,
  authorName,
  dayDate,
  due,
  formatCount,
  isSettled,
  isUnread,
  localDay,
  longDate,
  relativeDay,
  shortDate,
  snippet,
  time,
  when,
} from '../lib/format'
import { useCapture, useContextItems, useHome } from '../lib/queries'
import { Eyebrow } from '../design-system/primitives/Eyebrow/Eyebrow'
import { PageHeader, PageHeaderActions, PageHeaderLeading, PageHeaderTitle } from '../design-system/patterns/PageHeader/PageHeader'

export const Route = createFileRoute('/')({ validateSearch: labelSearch, component: HomeScreen })

function entryStatus(e: Entry, today: string): string | null {
  if (e.kind === 'task' && e.done_at) return 'done'
  if (e.snoozed_until && !e.asking) return `snoozed until ${when(e.snoozed_until)}`
  if (localDay(new Date(e.created_at)) !== today) return `from ${relativeDay(new Date(e.created_at))}`
  return null
}

function readTime(body: string): string | null {
  const words = body.trim().split(/\s+/).filter(Boolean).length
  if (words < 70) return null
  return `${Math.max(1, Math.round(words / 220))} min read`
}

function HomeScreen() {
  const { label } = Route.useSearch()
  const navigate = useNavigate({ from: '/' })
  const { data: home, isPending, error, refetch } = useHome(label)
  const attention = useAttention()
  const shell = useShell()

  const captureRef = useRef<HTMLTextAreaElement>(null)
  const [focusedIndex, setFocusedIndex] = useState(0)
  const [snoozeOpenId, setSnoozeOpenId] = useState<number | null>(null)
  // Opened with the `s` key: show it without animation.
  const [snoozeByKey, setSnoozeByKey] = useState(false)
  const [jumpIdx, setJumpIdx] = useState(-1)
  const [mobileView, setMobileView] = useState<'feed' | 'tasks'>('feed')

  const feed = home?.feed ?? []
  const tasks = home?.tasks ?? []
  const upcoming = home?.upcoming ?? []

  const asking = useMemo(() => feed.filter((e) => e.asking), [feed])
  const urgentCount = useMemo(() => asking.filter((e) => e.attention === 'urgent').length, [asking])
  // The pill only settles in when it arrives while Today is open, not on first load.
  const [pillCanArrive, setPillCanArrive] = useState(false)
  useEffect(() => {
    if (home && asking.length === 0) setPillCanArrive(true)
  }, [home, asking.length])
  // Tasks ticked in the open list stay there until their exit has played, so the tick is seen.
  const [completing, setCompleting] = useState<ReadonlySet<number>>(() => new Set())
  const setTaskCompleting = useCallback((id: number, on: boolean) => {
    setCompleting((prev) => {
      if (prev.has(id) === on) return prev
      const next = new Set(prev)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })
  }, [])
  const openTasks = useMemo(() => tasks.filter((t) => !t.done_at || completing.has(t.id)), [tasks, completing])
  const doneTasks = useMemo(() => tasks.filter((t) => !!t.done_at && !completing.has(t.id)), [tasks, completing])
  const clampedFocus = feed.length > 0 ? Math.min(focusedIndex, feed.length - 1) : -1

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable)) return
      if (e.metaKey || e.ctrlKey || e.altKey || hasOpenOverlay()) return

      if (e.key === 'n') {
        e.preventDefault()
        captureRef.current?.focus()
      } else if (e.key === 'j' && feed.length > 0) {
        e.preventDefault()
        const nextIdx = Math.min(feed.length - 1, Math.max(0, clampedFocus) + 1)
        setFocusedIndex(nextIdx)
        const entry = feed[nextIdx]
        if (entry) {
          document.getElementById(`entry-${entry.id}`)?.scrollIntoView({ block: 'nearest' })
        }
      } else if (e.key === 'k' && feed.length > 0) {
        e.preventDefault()
        const nextIdx = Math.max(0, clampedFocus - 1)
        setFocusedIndex(nextIdx)
        const entry = feed[nextIdx]
        if (entry) {
          document.getElementById(`entry-${entry.id}`)?.scrollIntoView({ block: 'nearest' })
        }
      } else if (e.key === 'Enter' && clampedFocus >= 0) {
        const entry = feed[clampedFocus]
        if (entry) {
          e.preventDefault()
          setNavList(feed.map((f) => f.id), label ? `Today · #${label}` : 'Today')
          navigate({ to: '/entries/$id', params: { id: String(entry.id) } })
        }
      } else if (e.key === 'd' && clampedFocus >= 0) {
        const entry = feed[clampedFocus]
        if (entry?.asking) {
          e.preventDefault()
          attention.dismiss(entry)
        }
      } else if (e.key === 'u' && clampedFocus >= 0) {
        const entry = feed[clampedFocus]
        if (entry) {
          e.preventDefault()
          attention.setRead(entry, !entry.read_at)
        }
      } else if (e.key === 's' && clampedFocus >= 0) {
        const entry = feed[clampedFocus]
        if (entry?.asking) {
          e.preventDefault()
          setSnoozeByKey(true)
          setSnoozeOpenId((id) => (id === entry.id ? null : entry.id))
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [feed, clampedFocus, navigate, attention, label])

  function jumpToAsking() {
    if (asking.length === 0) return
    setMobileView('feed')
    const next = (jumpIdx + 1) % asking.length
    setJumpIdx(next)
    const target = asking[next]
    if (!target) return
    const targetIdx = feed.findIndex((e) => e.id === target.id)
    if (targetIdx >= 0) setFocusedIndex(targetIdx)
    window.requestAnimationFrame(() => {
      const el = document.getElementById(`entry-${target.id}`)
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      el?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' })
      el?.querySelector<HTMLElement>('a')?.focus({ preventScroll: true })
    })
  }

  if (isPending) return <main className="lg-loading" aria-busy="true" />
  if (error) {
    return (
      <main className="lg-empty lg-error-state">
        <p className="quiet">{error.message}</p>
        <Button size="sm" onClick={() => refetch()}>
          Retry
        </Button>
      </main>
    )
  }

  return (
    <main className="lg-home" data-mobile-view={mobileView}>
      <PageHeader>
        <PageHeaderLeading>
          <PageHeaderTitle>
            <span className="lg-title-long">{longDate(home.date)}</span>
            <span className="lg-title-short">{shortDate(home.date)}</span>
          </PageHeaderTitle>
          {label && (
            <BaseButton
              className="lg-active-filter"
              aria-label={`Clear #${label} filter`}
              title={`#${label}`}
              onClick={() => navigate({ search: { label: undefined }, replace: true })}
            >
              <span className="lg-active-filter-text">#{label}</span>
              <span aria-hidden="true">×</span>
            </BaseButton>
          )}
        </PageHeaderLeading>
        <PageHeaderActions>
          {feed.length > 0 && (
            <span className="lg-keys-hint" aria-hidden="true">
              <kbd>J</kbd>
              <kbd>K</kbd> move · <kbd>U</kbd> unread · <kbd>S</kbd> snooze · <kbd>D</kbd> dismiss
            </span>
          )}
          {asking.length > 0 && (
            <BaseButton
              className="lg-status-pill"
              aria-label={urgentCount > 0 ? 'Urgent waiting' : 'Needs your eye'}
              data-urgent={urgentCount > 0 || undefined}
              data-arrive={pillCanArrive || undefined}
              onClick={jumpToAsking}
            >
              <span className="lg-status-dot" aria-hidden="true" />
              <span className="lg-status-long">{urgentCount > 0 ? 'Urgent waiting' : 'Needs your eye'}</span>
              <span className="lg-status-short">{urgentCount > 0 ? 'Urgent' : 'Needs you'}</span>
              <ArrowDown size={11} />
            </BaseButton>
          )}
          {/* Phones: Today's header is the top bar, so it carries the shell's two tools. */}
          <Button iconOnly className="lg-phone-tool" aria-label="Jump or search" onClick={shell.openPalette}>
            <Search size={16} />
          </Button>
          <Button iconOnly className="lg-phone-tool" aria-label="Preferences" onClick={shell.openPrefs}>
            <Sliders size={16} />
          </Button>
        </PageHeaderActions>
      </PageHeader>

      <MobileLabelFilter label={label} onChange={(l) => navigate({ search: { label: l }, replace: true })} />

      <div className="lg-mobile-switch-wrap">
        <SegmentedControl
          aria-label="Today view"
          className="lg-mobile-switch"
          value={mobileView}
          onValueChange={(val) => {
            if (val === 'feed' || val === 'tasks') setMobileView(val)
          }}
        >
          <SegmentedControlIndicator className="lg-mobile-switch-ind" />
          <SegmentedControlItem value="feed" className="lg-mobile-switch-item">
            Feed
          </SegmentedControlItem>
          <SegmentedControlItem value="tasks" className="lg-mobile-switch-item">
            Tasks{openTasks.length > 0 ? ` · ${formatCount(openTasks.length)}` : ''}
          </SegmentedControlItem>
        </SegmentedControl>
      </div>

      <div className="lg-capture-wrap">
        <CaptureLine ref={captureRef} label={label} variant="bar" />
      </div>

      <div className="lg-split">
        <section className="lg-feed-pane" aria-label="Today's timeline">
          {feed.length === 0 ? (
            <div className="lg-empty">
              {label
                ? `No entries under #${label} today.`
                : 'A quiet desk so far. Your agents write here when they have something for you.'}
            </div>
          ) : (
            <div className="lg-rows">
              {feed.map((entry, idx) => (
                <LedgerRow
                  key={entry.id}
                  entry={entry}
                  today={home.date}
                  focused={idx === clampedFocus}
                  snoozeOpen={snoozeOpenId === entry.id}
                  snoozeInstant={snoozeByKey}
                  onFocusRow={() => setFocusedIndex(idx)}
                  onOpenEntry={() => setNavList(feed.map((f) => f.id), label ? `Today · #${label}` : 'Today')}
                  onSnoozeOpenChange={(open) => {
                    if (open) setSnoozeByKey(false)
                    setSnoozeOpenId(open ? entry.id : null)
                  }}
                />
              ))}
              <p className="lg-feed-end">That’s everything since this morning.</p>
            </div>
          )}
        </section>

        <aside className="lg-side-pane" aria-label="Your tasks and upcoming">
          <NowBlock label={label} />
          <Separator className="lg-sep" />
          <section className="lg-side-block" aria-labelledby="tasks-title">
            <div className="lg-side-head">
              <Eyebrow render={<h2 />} tone="secondary" id="tasks-title">
                Your tasks
              </Eyebrow>
              <span className="lg-side-sub">{formatCount(openTasks.length)} open</span>
            </div>
            <QuickTask label={label} />
            {openTasks.length === 0 ? (
              <p className="rail-empty">All clear. Add one above or start capture with [].</p>
            ) : (
              <TaskList tasks={openTasks} completing={completing} onCompletingChange={setTaskCompleting} />
            )}
            {doneTasks.length > 0 && (
              <Collapsible className="lg-done-wrap">
                <CollapsibleTrigger className="lg-done-btn">
                  {(s) => (s.open ? 'Hide completed' : `${formatCount(doneTasks.length)} completed`)}
                </CollapsibleTrigger>
                <CollapsiblePanel className="lg-done-panel">
                  <TaskList tasks={doneTasks} />
                </CollapsiblePanel>
              </Collapsible>
            )}
          </section>

          {upcoming.length > 0 && (
            <>
              <Separator className="lg-sep" />
              <section className="lg-side-block" aria-labelledby="upcoming-title">
                <div className="lg-side-head">
                  <Eyebrow render={<h2 />} tone="secondary" id="upcoming-title">
                    Coming up
                  </Eyebrow>
                </div>
                <ul className="lg-up-list">
                  {upcoming.map((e) => {
                    const isSnooze = !!e.snoozed_until
                    const at = e.snoozed_until ? new Date(e.snoozed_until) : dayDate(e.due_on!)
                    return (
                      <li key={e.id}>
                        <Link
                          to="/entries/$id"
                          params={{ id: String(e.id) }}
                          className="lg-up-row"
                          title={e.title}
                          onClick={() => setNavList(upcoming.map((u) => u.id), 'Coming up')}
                        >
                          <span className="lg-up-day">{relativeDay(at)}</span>
                          <span className="lg-up-title" dir="auto">{e.title}</span>
                          <span className="lg-up-icon" title={isSnooze ? 'Returning from snooze' : 'Due'}>
                            {isSnooze ? <Clock size={12} /> : <Calendar size={12} />}
                          </span>
                        </Link>
                      </li>
                    )
                  })}
                </ul>
              </section>
            </>
          )}
        </aside>
      </div>
    </main>
  )
}

const HEALTH: Record<string, string> = { on_track: 'on track', at_risk: 'at risk', off_track: 'off track', paused: 'paused' }

/** What I said this week is about, and the project a label filter is on, so I see them every morning and keep them true. */
function NowBlock({ label }: { label?: string }) {
  const { data } = useContextItems(false)
  const items = data?.items ?? []
  const now = items.filter((i) => i.section === 'now' && !i.lapsed && !i.archived_at)
  const project = label ? items.find((i) => i.section === 'project' && i.label === label && !i.archived_at) : undefined
  if (!data) {
    // Hold the block's place while it loads so Your tasks doesn't jump down after.
    return (
      <section className="lg-side-block" aria-labelledby="now-title" aria-busy="true">
        <div className="lg-side-head">
          <Eyebrow render={<h2 />} tone="secondary" id="now-title">
            Now
          </Eyebrow>
        </div>
      </section>
    )
  }

  return (
    <section className="lg-side-block" aria-labelledby="now-title">
      <div className="lg-side-head">
        <Eyebrow render={<h2 />} tone="secondary" id="now-title">
          Now
        </Eyebrow>
        <Link to="/context" className="lg-side-sub lg-side-link">
          Context
        </Link>
      </div>
      {project && (
        <ul className="lg-up-list">
          <NowRow item={project} gutter={project.status ? HEALTH[project.status] ?? project.status : 'project'} />
        </ul>
      )}
      {now.length === 0 ? (
        <p className="rail-empty">
          Nothing in Now. <Link to="/context">Say what this week is about</Link> so your agents know.
        </p>
      ) : (
        <ul className="lg-up-list">
          {now.map((i) => (
            <NowRow key={i.id} item={i} gutter={i.due_on ? `until ${relativeDay(dayDate(i.due_on))}` : ''} />
          ))}
        </ul>
      )}
    </section>
  )
}

function NowRow({ item, gutter }: { item: ContextItem; gutter: string }) {
  const tone = item.status === 'at_risk' || item.status === 'off_track'
  return (
    <li className="lg-now-item">
      <Link to="/context" search={{ item: item.id }} className="lg-up-row lg-now-row" title={item.title}>
        <span className="lg-up-title" dir="auto">
          {item.title}
        </span>
        {item.stale ? (
          <span className="lg-now-stale">Stale</span>
        ) : (
          gutter && (
            <span className="lg-now-meta" data-strong={tone || undefined}>
              {gutter}
            </span>
          )
        )}
      </Link>
    </li>
  )
}

function LedgerRow({
  entry,
  today,
  focused,
  snoozeOpen,
  snoozeInstant,
  onFocusRow,
  onOpenEntry,
  onSnoozeOpenChange,
}: {
  entry: Entry
  today: string
  focused: boolean
  snoozeOpen: boolean
  snoozeInstant?: boolean
  onFocusRow: () => void
  onOpenEntry: () => void
  onSnoozeOpenChange: (open: boolean) => void
}) {
  const attention = useAttention()
  const urgent = entry.asking && entry.attention === 'urgent'
  const unread = isUnread(entry)
  const text = snippet(entry.body)
  const status = entryStatus(entry, today)
  const minutes = entry.kind === 'report' ? readTime(entry.body) : null
  const quiet = isSettled(entry)
  const timeText = time(entry.surfaced_at)

  return (
    <article
      id={`entry-${entry.id}`}
      className="lg-row"
      data-focused={focused || undefined}
      data-kind={entry.kind}
      data-asking={entry.asking ? (urgent ? 'urgent' : 'normal') : undefined}
      data-quiet={quiet || undefined}
      onMouseEnter={onFocusRow}
    >
      <div className="lg-gutter" aria-hidden="true">
        <time className="lg-time">{timeText}</time>
        {unread && <span className="unread-dot" />}
      </div>

      <div className="lg-row-content">
        <div className="lg-row-top">
          {entry.kind === 'task' && (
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

          <Link to="/entries/$id" params={{ id: String(entry.id) }} className="lg-row-link" onClick={onOpenEntry}>
            <span className="lg-row-meta">
              <span className="lg-row-meta-lead">
                <span className="dot" style={{ background: authorColor(entry.author) }} aria-hidden="true" />
                <span className="lg-row-author" title={authorName(entry.author)}>
                  {authorName(entry.author)}
                </span>
                {minutes && <span className="meta-quiet">· {minutes}</span>}
                {entry.asking && (
                  <span className="lg-row-badge" data-urgent={urgent || undefined}>
                    {askingLabel(entry)}
                  </span>
                )}
                <span className="lg-inline-time">
                  <time className="lg-time">{timeText}</time>
                  {unread && <span className="unread-dot" aria-label="Unread" />}
                </span>
              </span>
              {entry.labels.slice(0, 3).map((l) => (
                <span key={l} className="lg-row-tag" title={`#${l}`}>
                  #{l}
                </span>
              ))}
              {entry.labels.length > 3 && (
                <span
                  className="lg-row-tag-more"
                  title={entry.labels
                    .slice(3)
                    .map((l) => `#${l}`)
                    .join(', ')}
                >
                  +{entry.labels.length - 3}
                </span>
              )}
              {status && <span className="lg-row-stamp">{status}</span>}
              {entry.edited_since_read && <span className="lg-row-stamp">edited</span>}
            </span>
            <span
              className="lg-row-title"
              dir="auto"
              data-unread={unread || undefined}
              data-done={entry.done_at ? true : undefined}
            >
              {entry.title}
            </span>
            {text && (
              <span className="lg-row-snippet" dir="auto">
                {text}
              </span>
            )}
          </Link>
        </div>

        {entry.asking && (
          <div className="lg-row-actions">
            {entry.kind === 'task' && (
              <Button
                size="sm" className="lg-action-btn"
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
              open={snoozeOpen}
              instant={snoozeInstant}
              onOpenChange={onSnoozeOpenChange}
              onPick={(until) => attention.snooze(entry, until)}
            />
            <Button
              variant="quiet" size="sm" className="lg-action-btn"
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
}

function QuickTask({ label }: { label?: string }) {
  const [text, setText] = useState('')
  const capture = useCapture()
  const toast = useToast()

  function submit(e: React.FormEvent) {
    e.preventDefault()
    const trimmed = text.trim()
    if (!trimmed || capture.isPending) return
    const payload = trimmed.startsWith('[]') ? trimmed : `[] ${trimmed}`
    capture.mutate(
      { text: payload, label },
      {
        onSuccess: () => {
          setText('')
          toast({ message: 'Added to your tasks' })
        },
        onError: (err) => toast({ message: err.message }),
      },
    )
  }

  return (
    <form className="lg-side-add" onSubmit={submit}>
      <Field>
        <FieldLabel className="visually-hidden">Add a task</FieldLabel>
        <Input
          value={text}
          onValueChange={setText}
          placeholder="+ Add task (e.g. call Lena fri)"
          enterKeyHint="done"
          autoCapitalize="sentences"
        />
      </Field>
    </form>
  )
}

/** How long a ticked task stays put before it leaves, and how long leaving takes
 * (`.lg-task-slot` in ledger.css). */
const TASK_HOLD_MS = 450
const TASK_LEAVE_MS = 200

function TaskList({
  tasks,
  completing,
  onCompletingChange,
}: {
  tasks: Entry[]
  completing?: ReadonlySet<number>
  onCompletingChange?: (id: number, on: boolean) => void
}) {
  return (
    <ul className="lg-task-list">
      {tasks.map((t) => (
        <TaskRow
          key={t.id}
          task={t}
          completing={completing?.has(t.id) ?? false}
          onCompletingChange={onCompletingChange}
          onOpen={() => setNavList(tasks.map((item) => item.id), 'Tasks')}
        />
      ))}
    </ul>
  )
}

function TaskRow({
  task: t,
  completing,
  onCompletingChange,
  onOpen,
}: {
  task: Entry
  completing: boolean
  onCompletingChange?: (id: number, on: boolean) => void
  onOpen: () => void
}) {
  const attention = useAttention()
  const done = !!t.done_at
  const [leaving, setLeaving] = useState(false)

  // The hold starts once the server has stored the tick (done_at lands), so a failed
  // request never animates a task away. Unticking during the hold cancels it.
  useEffect(() => {
    if (!completing || !done || !onCompletingChange) return
    let leave = 0
    const hold = window.setTimeout(() => {
      setLeaving(true)
      leave = window.setTimeout(() => onCompletingChange(t.id, false), TASK_LEAVE_MS)
    }, TASK_HOLD_MS)
    return () => {
      window.clearTimeout(hold)
      window.clearTimeout(leave)
      setLeaving(false)
    }
  }, [completing, done, onCompletingChange, t.id])

  const d = t.due_on ? due(t.due_on) : null
  const meta = [d?.label, t.author.kind === 'agent' ? authorName(t.author) : null].filter(Boolean).join(' · ')
  return (
    <li className="lg-task-slot" data-leaving={leaving || undefined}>
      <div className="lg-task-clip">
        <div className="lg-task" data-done={done || undefined}>
          <Checkbox
            className="lg-check"
            checked={done}
            aria-label={done ? `Reopen ${t.title}` : `Complete ${t.title}`}
            onCheckedChange={() => {
              onCompletingChange?.(t.id, !done)
              attention.setDone(t, !done)
            }}
          >
            <CheckboxIndicator className="lg-check-ind">
              <Check size={10} />
            </CheckboxIndicator>
          </Checkbox>
          <Link to="/entries/$id" params={{ id: String(t.id) }} className="lg-task-btn" onClick={onOpen}>
            <span className="lg-task-title" dir="auto">{t.title}</span>
            {meta && !done && (
              <span className="lg-task-due" data-late={d?.late || undefined}>
                {meta}
              </span>
            )}
          </Link>
          {!done && !t.key && (
            <DuePopover
              title={t.title}
              value={t.due_on}
              onPick={(day) => attention.setDue(t, day)}
              triggerClassName="lg-task-due-btn"
              triggerRender={<Button variant="quiet" iconOnly />}
              align="end"
            >
              <Calendar size={13} />
            </DuePopover>
          )}
        </div>
      </div>
    </li>
  )
}
