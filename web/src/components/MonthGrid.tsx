// The month grid beside a day: a dot where something happened, a ring where something is
// due or coming back, today in amber, the open day in ink.

import { Link } from '@tanstack/react-router'
import { useState } from 'react'

import { addMonths, dayDate, localDay, longDate, monthName } from '../lib/format'
import { useMonth } from '../lib/queries'

const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S']

export function MonthGrid({ selected, today, label }: { selected: string; today: string; label?: string }) {
  const [month, setMonth] = useState(selected.slice(0, 7))
  const [shownFor, setShownFor] = useState(selected)
  // Opening another day from elsewhere shows its month.
  if (shownFor !== selected) {
    setShownFor(selected)
    setMonth(selected.slice(0, 7))
  }
  const { data } = useMonth(month, label)

  const first = dayDate(`${month}-01`)
  const lead = (first.getDay() + 6) % 7
  const cells: (string | null)[] = Array.from({ length: lead }, () => null)
  for (const d = new Date(first); d.getMonth() === first.getMonth(); d.setDate(d.getDate() + 1)) cells.push(localDay(d))

  return (
    <section className="month" aria-labelledby="month-title">
      <div className="month-head">
        <h2 id="month-title" className="month-title">{monthName(month)}</h2>
        <button type="button" className="ghost month-nav" aria-label="Previous month" onClick={() => setMonth(addMonths(month, -1))}>‹</button>
        <Link to="/days/$date" params={{ date: today }} search={{ label }} className="ghost month-today">Today</Link>
        <button type="button" className="ghost month-nav" aria-label="Next month" onClick={() => setMonth(addMonths(month, 1))}>›</button>
      </div>
      <div className="month-grid" role="presentation">
        {WEEKDAYS.map((w, i) => (
          <span key={i} className="month-weekday" aria-hidden="true">{w}</span>
        ))}
        {cells.map((day, i) => {
          if (!day) return <span key={`blank-${i}`} />
          const mark = data?.days[day]
          const state = day === selected ? 'selected' : day === today ? 'today' : day > today ? 'future' : undefined
          const dot = day === today ? 'today' : mark?.ahead ? 'ahead' : mark?.happened ? 'happened' : undefined
          return (
            <Link
              key={day}
              to="/days/$date"
              params={{ date: day }}
              search={{ label }}
              className="month-day"
              data-state={state}
              aria-label={longDate(day)}
              aria-current={day === selected ? 'date' : undefined}
            >
              <span className="month-n">{Number(day.slice(8))}</span>
              <span className="month-dot" data-mark={dot} aria-hidden="true" />
            </Link>
          )
        })}
      </div>
      <div className="month-legend">
        <span><span className="month-dot" data-mark="happened" aria-hidden="true" />happened</span>
        <span><span className="month-dot" data-mark="ahead" aria-hidden="true" />due or coming back</span>
      </div>
    </section>
  )
}
