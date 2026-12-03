import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { useRef, useState } from 'react'

import { CaptureLine } from '../components/CaptureLine'
import { LabelFilter, labelSearch } from '../components/LabelFilter'
import { EntryCard } from '../components/EntryCard'
import { Check, Chevron } from '../components/Icons'
import type { Agent, Entry } from '../lib/api'
import { useAttention } from '../lib/actions'
import { ago, authorName, due, longDate, relativeDay, dayDate } from '../lib/format'
import { useKeys } from '../lib/keyboard'
import { useHome } from '../lib/queries'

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

  return (
    <main className="page home">
      <section className="home-main" aria-label="Home">
        <div className="page-head">
          <div className="page-heading">
            <div className="eyebrow">Today</div>
            <h1 className="page-title">{longDate(home.date)}</h1>
          </div>
          <LabelFilter label={label} onChange={(l) => navigate({ search: { label: l }, replace: true })} />
        </div>

        <div className="home-capture">
          <CaptureLine ref={capture} label={label} />
        </div>

        <TasksRow tasks={home.tasks} />

        <div className="feed">
          {asking.length > 0 && (
            <div className="feed-jump">
              <button type="button" className="ghost jump" onClick={jump}>
                Jump to what needs you
              </button>
            </div>
          )}
          {home.feed.length === 0 ? (
            <p className="quiet feed-empty">
              {label ? `Nothing with #${label} today.` : 'Nothing yet today. Your agents write here when they have something for you.'}
            </p>
          ) : (
            home.feed.map((e) => <EntryCard key={e.id} entry={e} today={home.date} />)
          )}
          {home.feed.length > 0 && <p className="feed-end">That's everything since this morning.</p>}
        </div>
      </section>

      <aside className="rail" aria-label="Your tasks and agents">
        <Tasks tasks={home.tasks} />
        <Upcoming entries={home.upcoming} />
        <Agents agents={home.agents} />
      </aside>
    </main>
  )
}

function Tasks({ tasks }: { tasks: Entry[] }) {
  return (
    <section className="rail-section" aria-labelledby="tasks-title">
      <h2 id="tasks-title" className="rail-title">Your tasks</h2>
      {tasks.length === 0 ? <p className="rail-empty">No open tasks. Start a line with [] to add one.</p> : <TaskList tasks={tasks} />}
    </section>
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

/** On phones the side column is gone; tasks fold into a row above the feed. */
function TasksRow({ tasks }: { tasks: Entry[] }) {
  const [open, setOpen] = useState(false)
  const next = tasks.find((t) => !t.done_at)
  return (
    <section className="tasks-row" aria-label="Your tasks">
      <button type="button" className="tasks-row-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="tasks-row-title">Your tasks</span>
        {!open && <span className="tasks-row-peek">{next ? `Next: ${next.title}` : 'All done'}</span>}
        <Chevron open={open} />
      </button>
      {open && (tasks.length ? <TaskList tasks={tasks} /> : <p className="rail-empty">No open tasks.</p>)}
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
          const at = e.snoozed_until ? new Date(e.snoozed_until) : dayDate(e.due_on!)
          return (
            <li key={e.id}>
              <Link to="/entries/$id" params={{ id: String(e.id) }} className="rail-row">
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
      <h2 id="agents-title" className="rail-title">Agents</h2>
      {agents.length === 0 ? (
        <p className="rail-empty">
          No agents yet. <Link to="/agents">Add one</Link>
        </p>
      ) : (
        <ul className="rail-list">
          {agents.map((a) => (
            <li key={a.id}>
              <Link to="/agents" className="rail-row">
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
