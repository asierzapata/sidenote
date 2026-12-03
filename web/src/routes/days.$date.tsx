import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import { Clock } from '../components/Icons'
import { LabelFilter, labelSearch } from '../components/LabelFilter'
import { MonthGrid } from '../components/MonthGrid'
import { useToast } from '../components/Toast'
import type { EntryEvent, Happened } from '../lib/api'
import { authorColor, authorName, describe, localDay, longDate, revertable, time } from '../lib/format'
import { keys, useDay, useEntryAction } from '../lib/queries'

export const Route = createFileRoute('/days/$date')({ validateSearch: labelSearch, component: DayScreen })

function DayScreen() {
  const { date } = Route.useParams()
  const today = localDay(new Date())
  const { label } = Route.useSearch()
  const navigate = useNavigate({ from: '/days/$date' })
  const { data: day, isPending, error } = useDay(date, label)
  const past = date < today
  const future = date > today

  return (
    <main className="page days">
      <section className="days-main" aria-label="Day">
        <div className="page-head">
          <div className="page-heading">
            <div className="eyebrow">{past ? 'What happened' : future ? 'What’s ahead' : 'Today so far'}</div>
            <h1 className="page-title">{longDate(date)}</h1>
          </div>
          <LabelFilter label={label} onChange={(l) => navigate({ search: { label: l }, replace: true })} />
        </div>

        {isPending ? (
          <div aria-busy="true" />
        ) : error ? (
          <p className="quiet">{error.message}</p>
        ) : (
          <>
            {!future && (
              day.happened.length === 0 ? (
                <p className="quiet">{past ? 'Nothing happened this day.' : 'Nothing has happened yet today.'}</p>
              ) : (
                <ol className="day-list">
                  {day.happened.map((h) => <HappenedRow key={h.events[0]!.id} row={h} date={date} />)}
                </ol>
              )
            )}

            {day.due.length > 0 && (
              <section className="day-section" aria-labelledby="due-title">
                <h2 id="due-title" className="section-title">{past ? 'Was due' : 'Due'}</h2>
                <ul className="rail-list">
                  {day.due.map((e) => (
                    <li key={e.id}>
                      <Link to="/entries/$id" params={{ id: String(e.id) }} className="day-due" data-done={e.done_at ? true : undefined}>
                        <span className="day-due-box" aria-hidden="true" />
                        <span className="day-due-title">{e.title}</span>
                        <span className="meta-quiet day-due-who">
                          <span className="dot" style={{ background: authorColor(e.author) }} aria-hidden="true" />
                          {e.done_at ? 'Done' : authorName(e.author)}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {day.returning.length > 0 && (
              <section className="day-section" aria-labelledby="back-title">
                <h2 id="back-title" className="section-title">Coming back from snooze</h2>
                <ul className="rail-list">
                  {day.returning.map((r) => (
                    <li key={r.entry.id}>
                      <Link to="/entries/$id" params={{ id: String(r.entry.id) }} className="day-due">
                        <Clock />
                        <span className="day-due-title">{r.entry.title}</span>
                        <span className="meta-quiet">{time(r.at)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {future && day.due.length === 0 && day.returning.length === 0 && (
              <p className="quiet">Nothing due, and nothing coming back.</p>
            )}
          </>
        )}
      </section>

      <aside className="days-rail" aria-label="Calendar">
        <MonthGrid selected={date} today={today} label={label} />
      </aside>
    </main>
  )
}

/** How a row reads after the author's name. Notes are mine, on the entry the row names. */
function verb(row: Happened): string {
  if (row.events.length > 1) return 'edited'
  if (row.on_note) return row.action === 'created' ? 'added a note' : row.action === 'deleted' ? 'deleted a note' : 'edited a note'
  // The row already names the entry: "wrote", not "wrote this".
  return describe(row.events[0]!).replace(/ (this|it)\b/, '')
}

function HappenedRow({ row, date }: { row: Happened; date: string }) {
  const [open, setOpen] = useState(false)
  const folded = row.events.length > 1
  const single = row.events[0]!
  const range = folded ? `${time(single.at)}–${time(row.at)}` : time(row.at)
  return (
    <li className="day-row">
      <div className="day-row-main">
        <span className="dot" style={{ background: authorColor(row.actor) }} aria-hidden="true" />
        <div className="day-row-text">
          {row.deleted ? (
            <span className="day-row-title" data-deleted>{row.title}</span>
          ) : (
            <Link to="/entries/$id" params={{ id: String(row.entry_id) }} className="day-row-title">{row.title}</Link>
          )}
          <span className="day-row-meta">
            {authorName(row.actor)} {verb(row)} · {range}
          </span>
        </div>
        {folded && (
          <button type="button" className="pill pill-small" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? 'Hide' : `${row.events.length} edits`}
          </button>
        )}
        {!folded && !row.deleted && <Revert event={single} actor={row.actor.kind} date={date} />}
      </div>
      {folded && open && (
        <ol className="day-burst">
          {row.events.map((e) => (
            <li key={e.id} className="day-burst-row">
              <span className="history-time">{time(e.at)}</span>
              <span className="day-burst-text">{describe(e)}</span>
              {!row.deleted && <Revert event={e} actor={row.actor.kind} date={date} />}
            </li>
          ))}
        </ol>
      )}
    </li>
  )
}

/** Revert is for what agents changed; my own changes I undo where I made them. */
function Revert({ event, actor, date }: { event: EntryEvent; actor: string; date: string }) {
  const action = useEntryAction()
  const toast = useToast()
  const client = useQueryClient()
  if (actor !== 'agent' || !revertable(event)) return null
  return (
    <button
      type="button"
      className="ghost revert"
      onClick={() =>
        action.mutate(
          { kind: 'revert', id: event.entry_id, eventId: event.id },
          {
            onSuccess: () => {
              toast({ message: 'Reverted' })
              client.invalidateQueries({ queryKey: keys.day(date) })
            },
            onError: (err) => toast({ message: err.message }),
          },
        )
      }
    >
      Revert
    </button>
  )
}
