import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { useRef, useState } from 'react'

import { CaptureLine } from '../components/CaptureLine'
import { EntryCard } from '../components/EntryCard'
import { ArrowDown, Calendar, Check, Chevron, Clock, Plus } from '../components/Icons'
import { LabelFilter, labelSearch } from '../components/LabelFilter'
import { useToast } from '../components/Toast'
import type { Agent, Entry } from '../lib/api'
import { useAttention } from '../lib/actions'
import { ago, authorName, dayDate, due, longDate, relativeDay } from '../lib/format'
import { useKeys } from '../lib/keyboard'
import { useCapture, useHome } from '../lib/queries'

export const Route = createFileRoute('/')({ validateSearch: labelSearch, component: HomeScreen })

function HomeScreen() {
  const { label } = Route.useSearch()
  const navigate = useNavigate({ from: '/' })
  const { data: home, isPending, error } = useHome(label)
  const capture = useRef<HTMLTextAreaElement>(null)
  const [jumped, setJumped] = useState(-1)

  useKeys({ n: () => capture.current?.focus() })

  if (isPending) return <main className="page" aria-busy="true" />
  if (error) return <main className="page"><p className="quiet">{error.message}</p></main>

  const asking = home.feed.filter((e) => e.asking)
  const urgentCount = asking.filter((e) => e.attention === 'urgent').length
  const openTasks = home.tasks.filter((t) => !t.done_at)

  function jump() {
    const next = (jumped + 1) % asking.length
    const target = asking[next]
    if (!target) return
    setJumped(next)
    const el = document.getElementById(`entry-${target.id}`)
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    el?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' })
    el?.querySelector<HTMLElement>('a')?.focus({ preventScroll: true })
  }

  // Calm editorial day-rhythm line (prose, never red unread count badges).
  const rhythmParts: string[] = []
  if (home.feed.length === 1) rhythmParts.push('1 entry today')
  else if (home.feed.length > 1) rhythmParts.push(`${home.feed.length} entries today`)
  if (openTasks.length === 1) rhythmParts.push('1 open task')
  else if (openTasks.length > 1) rhythmParts.push(`${openTasks.length} open tasks`)

  return (
    <main className="page home">
      <section className="home-main" aria-label="Home">
        <header className="masthead">
          <div className="masthead-top">
            <div className="page-heading">
              <div className="eyebrow">The Desk · Today</div>
              <h1 className="page-title">{longDate(home.date)}</h1>
              {rhythmParts.length > 0 && (
                <p className="masthead-rhythm">{rhythmParts.join(' · ')}</p>
              )}
            </div>
            {asking.length > 0 && (
              <button
                type="button"
                className="jump-pill"
                data-urgent={urgentCount > 0 || undefined}
                onClick={jump}
              >
                <span className="jump-dot" aria-hidden="true" />
                <span>{urgentCount > 0 ? 'Jump to urgent' : 'Jump to what needs you'}</span>
                <ArrowDown size={13} />
              </button>
            )}
          </div>
          <LabelFilter label={label} onChange={(l) => navigate({ search: { label: l }, replace: true })} />
        </header>

        <div className="home-capture">
          <CaptureLine ref={capture} label={label} />
        </div>

        <TasksRow tasks={home.tasks} label={label} />

        <div className="feed">
          {home.feed.length === 0 ? (
            <div className="feed-empty-sheet">
              <p className="quiet">
                {label
                  ? `Nothing filed under #${label} today.`
                  : 'A quiet desk so far. Your agents write here when they have something for you.'}
              </p>
            </div>
          ) : (
            home.feed.map((e) => <EntryCard key={e.id} entry={e} today={home.date} />)
          )}
          {home.feed.length > 0 && (
            <p className="feed-end">That's everything since this morning.</p>
          )}
        </div>
      </section>

      <aside className="rail" aria-label="Your tasks and agents">
        <Tasks tasks={home.tasks} label={label} />
        <Upcoming entries={home.upcoming} />
        <Agents agents={home.agents} />
      </aside>
    </main>
  )
}

function Tasks({ tasks, label }: { tasks: Entry[]; label?: string }) {
  const [adding, setAdding] = useState(false)
  const [showDone, setShowDone] = useState(false)
  const open = tasks.filter((t) => !t.done_at)
  const done = tasks.filter((t) => !!t.done_at)

  return (
    <section className="rail-section" aria-labelledby="tasks-title">
      <div className="rail-head">
        <h2 id="tasks-title" className="rail-title">Your tasks</h2>
        <button
          type="button"
          className="rail-action"
          aria-label="Add a task"
          onClick={() => setAdding((v) => !v)}
        >
          <Plus size={14} />
        </button>
      </div>
      {adding && <QuickTask label={label} onClose={() => setAdding(false)} />}
      {open.length === 0 && !adding ? (
        <p className="rail-empty">No open tasks. Press + or start a line with [] to add one.</p>
      ) : (
        <TaskList tasks={open} />
      )}
      {done.length > 0 && (
        <div className="rail-done-wrap">
          <button type="button" className="rail-done-toggle" onClick={() => setShowDone((v) => !v)}>
            {showDone ? 'Hide completed' : `${done.length} completed`}
          </button>
          {showDone && <TaskList tasks={done} />}
        </div>
      )}
    </section>
  )
}

function QuickTask({ label, onClose }: { label?: string; onClose: () => void }) {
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
    <form className="quick-task" onSubmit={submit}>
      <input
        autoFocus
        type="text"
        value={text}
        placeholder="New task… (e.g. call Lena fri)"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
      />
    </form>
  )
}

function TaskList({ tasks }: { tasks: Entry[] }) {
  const attention = useAttention()
  return (
    <ul className="tasks">
      {tasks.map((t) => {
        const done = !!t.done_at
        const d = t.due_on ? due(t.due_on) : null
        const meta = [d?.label, t.author.kind === 'agent' ? authorName(t.author) : null].filter(Boolean).join(' · ')
        return (
          <li key={t.id} className="task" data-done={done || undefined}>
            <button
              type="button"
              className="task-box"
              aria-label={done ? `Reopen ${t.title}` : `Complete ${t.title}`}
              aria-pressed={done}
              onClick={() => attention.setDone(t, !done)}
            >
              {done && <Check size={11} />}
            </button>
            <Link to="/entries/$id" params={{ id: String(t.id) }} className="task-text">
              <span className="task-title">{t.title}</span>
              {meta && !done && <span className="task-meta" data-late={d?.late || undefined}>{meta}</span>}
            </Link>
          </li>
        )
      })}
    </ul>
  )
}

/** On phones the side column is gone; tasks fold into a paper card above the feed. */
function TasksRow({ tasks, label }: { tasks: Entry[]; label?: string }) {
  const [open, setOpen] = useState(false)
  const openTasks = tasks.filter((t) => !t.done_at)
  const next = openTasks[0]
  return (
    <section className="tasks-row" aria-label="Your tasks">
      <button type="button" className="tasks-row-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="tasks-row-title">Your tasks</span>
        {!open && <span className="tasks-row-peek">{next ? `Next: ${next.title}` : 'All clear'}</span>}
        <Chevron open={open} />
      </button>
      {open && (
        <div className="tasks-row-body">
          <QuickTask label={label} onClose={() => {}} />
          {tasks.length ? <TaskList tasks={tasks} /> : <p className="rail-empty">No open tasks.</p>}
        </div>
      )}
    </section>
  )
}

function Upcoming({ entries }: { entries: Entry[] }) {
  if (entries.length === 0) return null
  return (
    <section className="rail-section" aria-labelledby="upcoming-title">
      <h2 id="upcoming-title" className="rail-title">Coming up</h2>
      <ul className="rail-list">
        {entries.map((e) => {
          const isSnooze = !!e.snoozed_until
          const at = e.snoozed_until ? new Date(e.snoozed_until) : dayDate(e.due_on!)
          return (
            <li key={e.id}>
              <Link to="/entries/$id" params={{ id: String(e.id) }} className="rail-row">
                <span className="rail-row-icon" title={isSnooze ? 'Returning from snooze' : 'Due'}>
                  {isSnooze ? <Clock size={13} /> : <Calendar size={13} />}
                </span>
                <span className="rail-row-day">{relativeDay(at)}</span>
                <span className="rail-row-title">{e.title}</span>
              </Link>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function Agents({ agents }: { agents: Agent[] }) {
  return (
    <section className="rail-section" aria-labelledby="agents-title">
      <div className="rail-head">
        <h2 id="agents-title" className="rail-title">Correspondents</h2>
        <Link to="/agents" className="rail-more-link">All</Link>
      </div>
      {agents.length === 0 ? (
        <p className="rail-empty">
          No agents yet. <Link to="/agents">Add one</Link>
        </p>
      ) : (
        <ul className="rail-list">
          {agents.map((a) => (
            <li key={a.id}>
              <Link to="/search" search={{ author: a.name }} className="rail-row">
                <span className="dot" style={{ background: a.color }} aria-hidden="true" />
                <span className="rail-row-title">{a.name}</span>
                <span className="rail-row-meta" data-quiet={a.quiet || undefined}>
                  {a.quiet ? 'missed a run' : ago(a.last_seen_at)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
