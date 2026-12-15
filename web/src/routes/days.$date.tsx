// Days, as a journal spread on the Ledger sheet: the month is the page you browse on, each
// day showing who was active and whether something is due, and the open day faces it. On a
// phone the month folds to the open day's week, with the month one press away.

import { useQueryClient } from '@tanstack/react-query'
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { Button as BaseButton } from '@ui-sdk/react/button'
import { Button } from '../design-system/primitives/Button/Button'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible'
import { useEffect, useState } from 'react'

import { DuePopover } from '../components/DuePopover'
import { Calendar, Check, Chevron, Clock } from '../design-system/icons/Icons'
import { labelSearch, MobileLabelFilter } from '../components/LabelFilter'
import { useToast } from '../components/Toast'
import { useAttention } from '../lib/actions'
import type { Author, Entry, EntryEvent, Happened } from '../lib/api'
import {
  addMonths,
  authorColor,
  authorName,
  dayDate,
  describe,
  localDay,
  longDate,
  monthName,
  revertable,
  shortDate,
  time,
} from '../lib/format'
import { PHONE } from '../lib/breakpoints'
import { useKeys } from '../lib/keyboard'
import { setNavList } from '../lib/nav-list'
import { keys, undoLast, useDay, useEntryAction, useMonth } from '../lib/queries'
import { Eyebrow } from '../design-system/primitives/Eyebrow/Eyebrow'
import { PageHeader, PageHeaderActions, PageHeaderLeading, PageHeaderTitle } from '../design-system/patterns/PageHeader/PageHeader'

export const Route = createFileRoute('/days/$date')({ validateSearch: labelSearch, component: DayScreen })

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

/** "2026-12-03" moved by n days. */
function addDays(date: string, n: number) {
  const d = dayDate(date)
  d.setDate(d.getDate() + n)
  return localDay(d)
}

/** Monday of the week that holds `date`. */
const weekStart = (date: string) => addDays(date, -((dayDate(date).getDay() + 6) % 7))

/** True while the viewport matches `query`, following resizes. */
function useMedia(query: string) {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const mq = window.matchMedia(query)
    const on = () => setMatches(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [query])
  return matches
}

function DayScreen() {
  const { date } = Route.useParams()
  const { label } = Route.useSearch()
  const navigate = useNavigate({ from: '/days/$date' })
  const today = localDay(new Date())
  const go = (d: string) => navigate({ to: '/days/$date', params: { date: d }, search: { label } })

  useKeys({
    ArrowLeft: () => go(addDays(date, -1)),
    ArrowRight: () => go(addDays(date, 1)),
    t: () => go(today),
  })

  return (
    <main className="lg-home dy">
      <PageHeader>
        <PageHeaderLeading>
          <div className="dy-heading">
            <Eyebrow>{date < today ? 'What happened' : date > today ? 'What’s ahead' : 'Today so far'}</Eyebrow>
            <PageHeaderTitle>{longDate(date)}</PageHeaderTitle>
          </div>
          {label && (
            <BaseButton
              className="lg-active-filter"
              aria-label={`Clear #${label} filter`}
              onClick={() => navigate({ search: { label: undefined }, replace: true })}
            >
              <span>#{label}</span>
              <span aria-hidden="true">×</span>
            </BaseButton>
          )}
        </PageHeaderLeading>
        <PageHeaderActions>
          <span className="lg-keys-hint" aria-hidden="true">
            <kbd>←</kbd>
            <kbd>→</kbd> day · <kbd>T</kbd> today
          </span>
          <div className="dy-step">
            <Button variant="quiet" iconOnly aria-label="Previous day" onClick={() => go(addDays(date, -1))}>‹</Button>
            <Button variant="quiet" iconOnly aria-label="Next day" onClick={() => go(addDays(date, 1))}>›</Button>
          </div>
        </PageHeaderActions>
      </PageHeader>

      <MobileLabelFilter label={label} onChange={(l) => navigate({ search: { label: l }, replace: true })} />

      <div className="dy-split">
        <div className="dy-cal-col">
          <MonthPane date={date} today={today} label={label} go={go} />
        </div>
        <DayPane date={date} today={today} label={label} />
      </div>
    </main>
  )
}

// ---- The month page ---------------------------------------------------------------------

function MonthPane({ date, today, label, go }: { date: string; today: string; label?: string; go: (d: string) => void }) {
  const [month, setMonth] = useState(date.slice(0, 7))
  const [shownFor, setShownFor] = useState(date)
  const phone = useMedia(PHONE)
  const [expanded, setExpanded] = useState(false)
  // Only a tap on the month name animates the swap between week and month.
  const [reveal, setReveal] = useState(false)
  // Opening another day shows its month, and folds the phone back to its week.
  if (shownFor !== date) {
    setShownFor(date)
    setMonth(date.slice(0, 7))
    setExpanded(false)
    setReveal(false)
  }

  const week = phone && !expanded
  const start = weekStart(date)
  const end = addDays(start, 6)
  // A week can straddle two months; both are fetched, and the same month is fetched once.
  const { data: first } = useMonth(week ? start.slice(0, 7) : month, label)
  const { data: second } = useMonth(week ? end.slice(0, 7) : month, label)
  const marks = { ...first?.days, ...second?.days }

  const cells: (string | null)[] = week ? Array.from({ length: 7 }, (_, i) => addDays(start, i)) : monthCells(month)
  // The week names the month it mostly sits in: the month of its Thursday.
  const title = monthName(week ? addDays(start, 3).slice(0, 7) : month)
  const step = (n: number) => (week ? go(addDays(date, 7 * n)) : setMonth(addMonths(month, n)))
  const unit = week ? 'week' : 'month'

  return (
    <section className="dy-cal" aria-label={title} data-week={week || undefined}>
      <div className="dy-cal-head">
        {phone ? (
          <BaseButton
            className="dy-cal-title dy-cal-toggle"
            aria-expanded={expanded}
            onClick={() => {
              setExpanded(!expanded)
              setReveal(true)
            }}
          >
            {title}
            <Chevron open={expanded} />
          </BaseButton>
        ) : (
          <h2 className="dy-cal-title">{title}</h2>
        )}
        <Button variant="quiet" iconOnly aria-label={`Previous ${unit}`} onClick={() => step(-1)}>‹</Button>
        <BaseButton className="dy-today" disabled={date === today} onClick={() => go(today)}>Today</BaseButton>
        <Button variant="quiet" iconOnly aria-label={`Next ${unit}`} onClick={() => step(1)}>›</Button>
      </div>

      <div key={week ? 'week' : 'month'} className="dy-grid" data-reveal={reveal || undefined}>
        {WEEKDAYS.map((w) => (
          <span key={w} className="dy-wd" aria-hidden="true">{w}</span>
        ))}
        {cells.map((d, i) => {
          if (!d) return <span key={`blank-${i}`} className="dy-blank" />
          const m = marks[d]
          const colors = actorColors(m?.actors ?? [])
          const said = [longDate(d), m?.happened ? `${m.happened} happened` : null, m?.ahead ? 'something due or coming back' : null]
          return (
            <Link
              key={d}
              to="/days/$date"
              params={{ date: d }}
              search={{ label }}
              className="dy-day"
              data-selected={d === date || undefined}
              data-today={d === today || undefined}
              data-future={d > today || undefined}
              aria-current={d === date ? 'date' : undefined}
              aria-label={said.filter(Boolean).join(', ')}
            >
              <span className="dy-n">{dayDate(d).getDate()}</span>
              {d === today && <span className="dy-today-tag" aria-hidden="true">Today</span>}
              {!!m?.happened && <span className="dy-count">{m.happened}</span>}
              <span className="dy-ticks" aria-hidden="true">
                {colors.slice(0, 4).map((c) => (
                  <span key={c} style={{ background: c }} />
                ))}
              </span>
              {m?.ahead && <span className="dy-ahead" aria-hidden="true" />}
            </Link>
          )
        })}
      </div>

      <div className="dy-legend" aria-hidden="true">
        <span><span className="dy-legend-tick" />who was active</span>
        <span><span className="dy-ahead dy-ahead-static" />due or coming back</span>
      </div>
    </section>
  )
}

function monthCells(month: string): (string | null)[] {
  const first = dayDate(`${month}-01`)
  const cells: (string | null)[] = Array.from({ length: (first.getDay() + 6) % 7 }, () => null)
  for (const d = new Date(first); d.getMonth() === first.getMonth(); d.setDate(d.getDate() + 1)) cells.push(localDay(d))
  while (cells.length % 7) cells.push(null)
  return cells
}

/** One tick per colour: I and Sidenote share the quiet one. */
function actorColors(actors: Author[]) {
  return [...new Set(actors.map(authorColor))]
}

// ---- The day page -------------------------------------------------------------------------

function DayPane({ date, today, label }: { date: string; today: string; label?: string }) {
  const { data: day, isPending, error, refetch } = useDay(date, label)
  const past = date < today
  const future = date > today

  if (isPending) return <section className="dy-page" aria-busy="true" />
  if (error) {
    return (
      <section className="dy-page lg-error-state">
        <p className="lg-empty">{error.message}</p>
        <Button size="sm" onClick={() => refetch()}>
          Retry
        </Button>
      </section>
    )
  }

  const open = day.due.filter((e) => !e.done_at).length
  const dayLabel = shortDate(date)
  const reversedHappened = [...day.happened].reverse()
  const dayNavIds = [
    ...day.due.map((t) => t.id),
    ...day.returning.map((r) => r.entry.id),
    ...reversedHappened.filter((r) => !r.deleted).map((r) => r.entry_id),
  ]
  const recordNav = () => setNavList(dayNavIds, dayLabel)
  return (
    <section className="dy-page" aria-label={longDate(date)}>
      {day.due.length > 0 && (
        <section className="lg-side-block" aria-labelledby="due-title">
          <div className="lg-side-head">
            <Eyebrow render={<h2 />} tone="secondary" id="due-title">{past ? 'Was due' : 'Due'}</Eyebrow>
            {open > 0 && <span className="lg-side-sub">{open} open</span>}
          </div>
          <DueList tasks={day.due} onOpen={recordNav} />
        </section>
      )}

      {day.returning.length > 0 && (
        <section className="lg-side-block" aria-labelledby="back-title">
          <div className="lg-side-head">
            <Eyebrow render={<h2 />} tone="secondary" id="back-title">Coming back</Eyebrow>
          </div>
          <ul className="lg-up-list">
            {day.returning.map((r) => (
              <li key={r.entry.id}>
                <Link to="/entries/$id" params={{ id: String(r.entry.id) }} className="lg-up-row" onClick={recordNav}>
                  <span className="lg-up-day">{time(r.at)}</span>
                  <span className="lg-up-title" title={r.entry.title}>{r.entry.title}</span>
                  <span className="lg-up-icon" title="Returning from snooze"><Clock size={12} /></span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {future ? (
        day.due.length + day.returning.length === 0 && <p className="lg-empty">Nothing due, and nothing coming back.</p>
      ) : (
        <section className="dy-happened" aria-labelledby="happened-title">
          <div className="lg-side-head">
            <Eyebrow render={<h2 />} tone="secondary" id="happened-title">Happened</Eyebrow>
            {day.happened.length > 0 && <span className="lg-side-sub">{day.happened.length}</span>}
          </div>
          {day.happened.length === 0 ? (
            <p className="lg-empty">{past ? 'A quiet day. Nothing happened.' : 'Nothing has happened yet today.'}</p>
          ) : (
            <ol className="dy-rows">
              {/* The API lists the day in order of time; newest reads first, like the feed. */}
              {reversedHappened.map((row) => <HappenedRow key={row.events[0]!.id} row={row} onOpen={recordNav} />)}
            </ol>
          )}
        </section>
      )}
    </section>
  )
}

function DueList({ tasks, onOpen }: { tasks: Entry[]; onOpen: () => void }) {
  const attention = useAttention()
  return (
    <ul className="lg-task-list">
      {tasks.map((t) => {
        const done = !!t.done_at
        return (
          <li key={t.id} className="lg-task" data-done={done || undefined}>
            <Checkbox
              className="lg-check"
              checked={done}
              aria-label={done ? `Reopen ${t.title}` : `Complete ${t.title}`}
              onCheckedChange={() => attention.setDone(t, !done)}
            >
              <CheckboxIndicator className="lg-check-ind">
                <Check size={10} />
              </CheckboxIndicator>
            </Checkbox>
            <Link to="/entries/$id" params={{ id: String(t.id) }} className="lg-task-btn" onClick={onOpen}>
              <span className="lg-task-title dy-clamp" title={t.title}>{t.title}</span>
              {t.author.kind === 'agent' && !done && <span className="lg-task-due">{authorName(t.author)}</span>}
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
          </li>
        )
      })}
    </ul>
  )
}

/** "over 8 min", "over 2 h": how long a run of edits went on; nothing within a minute. */
function span(row: Happened): string {
  const minutes = Math.round((new Date(row.at).getTime() - new Date(row.events[0]!.at).getTime()) / 60_000)
  if (minutes < 1) return ''
  return minutes < 60 ? ` over ${minutes} min` : ` over ${Math.round(minutes / 60)} h`
}

/** How a row reads after the author's name. Notes are mine, on the entry the row names. */
function verb(row: Happened): string {
  if (row.events.length > 1) return `made ${row.events.length} edits${span(row)}`
  if (row.on_note) return row.action === 'created' ? 'added a note' : row.action === 'deleted' ? 'deleted a note' : 'edited a note'
  // The row already names the entry: "wrote", not "wrote this".
  return describe(row.events[0]!).replace(/ (this|it)\b/, '')
}

function HappenedRow({ row, onOpen }: { row: Happened; onOpen: () => void }) {
  const burst = row.events.length > 1
  const first = row.events[0]!
  return (
    <li className="lg-row dy-row" data-deleted={row.deleted || undefined}>
      <div className="lg-gutter" aria-hidden="true">
        <time className="lg-time">{time(first.at)}</time>
      </div>
      <div className="lg-row-content">
        <div className="dy-row-top">
          <div className="dy-row-text">
            <span className="lg-row-meta">
              <span className="dot" style={{ background: authorColor(row.actor) }} aria-hidden="true" />
              <span className="lg-row-author dy-author">{authorName(row.actor)}</span>
              <span>{verb(row)}</span>
              <span className="lg-inline-time">
                <time className="lg-time">{time(first.at)}</time>
              </span>
            </span>
            {row.deleted ? (
              <span className="lg-row-title" data-done>{row.title}</span>
            ) : (
              <Link to="/entries/$id" params={{ id: String(row.entry_id) }} className="lg-row-link" onClick={onOpen}>
                <span className="lg-row-title">{row.title}</span>
              </Link>
            )}
          </div>
          {!burst && !row.deleted && <Revert event={first} actor={row.actor} />}
        </div>
        {burst && (
          <Collapsible className="dy-burst">
            <CollapsibleTrigger className="lg-done-btn">{(s) => (s.open ? 'Hide edits' : 'Show edits')}</CollapsibleTrigger>
            <CollapsiblePanel className="dy-burst-panel">
              <ol className="dy-burst-list">
                {row.events.map((e) => (
                  <li key={e.id}>
                    <time className="lg-time">{time(e.at)}</time>
                    <span className="dy-burst-text">{describe(e)}</span>
                    {!row.deleted && <Revert event={e} actor={row.actor} />}
                  </li>
                ))}
              </ol>
            </CollapsiblePanel>
          </Collapsible>
        )}
      </div>
    </li>
  )
}

/** Revert is for what agents changed; my own changes I undo where I made them. */
function Revert({ event, actor }: { event: EntryEvent; actor: Author }) {
  const client = useQueryClient()
  const action = useEntryAction()
  const toast = useToast()
  if (actor.kind !== 'agent' || !revertable(event)) return null
  return (
    <Button
      variant="quiet" size="sm" className="dy-revert"
      disabled={action.isPending}
      onClick={() =>
        action.mutate(
          { kind: 'revert', id: event.entry_id, eventId: event.id },
          {
            onSuccess: () =>
              toast({
                message: 'Reverted',
                undo: () => {
                  undoLast(client, event.entry_id, 'reverted')
                    .then(() => client.invalidateQueries({ queryKey: keys.days }))
                    .catch((err: Error) => toast({ message: err.message }))
                },
              }),
            onError: (err) => toast({ message: err.message }),
          },
        )
      }
    >
      Revert
    </Button>
  )
}
