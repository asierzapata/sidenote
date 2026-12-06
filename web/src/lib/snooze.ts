// Snooze presets and lightweight natural-language time parsing (e.g. "2h", "6pm", "fri 9am").

import type { DayHours } from './api'
import { relativeDay, time, weekday } from './format'

export interface Preset {
  label: string
  until: Date
  /** The exact time it resolves to, shown beside the label. */
  when: string
}

function at(base: Date, days: number, hour: number, minute = 0) {
  const d = new Date(base)
  d.setDate(d.getDate() + days)
  d.setHours(hour, minute, 0, 0)
  return d
}

export const hourLabel = (h: number) => `${String(h).padStart(2, '0')}:00`

export function presets(now = new Date(), hours: DayHours = { morning_hour: 8, evening_hour: 18 }): Preset[] {
  const { morning_hour: am, evening_hour: pm } = hours
  const hour = new Date(now.getTime() + 60 * 60_000)
  hour.setSeconds(0, 0)
  const evening = at(now, 0, pm)
  const morning = at(now, 1, am)
  const monday = at(now, ((8 - now.getDay()) % 7) || 7, am)
  const list: Preset[] = [{ label: 'In 1 hour', until: hour, when: time(hour.toISOString()) }]
  if (evening.getTime() - now.getTime() > 60 * 60_000) list.push({ label: 'This evening', until: evening, when: hourLabel(pm) })
  list.push({ label: 'Tomorrow morning', until: morning, when: `${weekday(morning)} ${hourLabel(am)}` })
  // On a Sunday, next Monday is tomorrow morning: don't offer the same time twice.
  if (monday.getTime() !== morning.getTime()) list.push({ label: 'Next Monday', until: monday, when: `${relativeDay(monday, now)} ${hourLabel(am)}` })
  return list
}

const WEEKDAYS: Record<string, number> = {
  sun: 0, sunday: 0,
  mon: 1, monday: 1,
  tue: 2, tues: 2, tuesday: 2,
  wed: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4,
  fri: 5, friday: 5,
  sat: 6, saturday: 6,
}

function formatWhen(d: Date, now: Date) {
  const day = relativeDay(d, now)
  const t = time(d.toISOString())
  return day === 'Today' ? t : `${day} ${t}`
}

function parseClock(raw: string): { h: number; m: number } | null {
  const m = raw.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i)
  if (!m) return null
  let h = Number(m[1])
  const min = m[2] ? Number(m[2]) : 0
  const mer = m[3]?.toLowerCase()
  if (min > 59) return null
  if (mer === 'pm' && h < 12) h += 12
  if (mer === 'am' && h === 12) h = 0
  if (h > 23) return null
  return { h, m: min }
}

/** Parses common typed snooze phrases like "30m", "2h", "6pm", "tomorrow 9am", "fri 10:30". */
export function parseSnooze(input: string, now = new Date(), morningHour = 8): Preset | null {
  const s = input.trim().toLowerCase()
  if (!s) return null

  // Relative durations: "30m", "2h", "3d", "in 45m"
  const rel = s.match(/^(?:in\s+)?(\d+)\s*(m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days)$/)
  if (rel) {
    const n = Number(rel[1])
    const unit = rel[2]![0]
    if (n <= 0) return null
    const d = new Date(now)
    if (unit === 'm') d.setMinutes(d.getMinutes() + n, 0, 0)
    else if (unit === 'h') d.setHours(d.getHours() + n, d.getMinutes(), 0, 0)
    else d.setDate(d.getDate() + n)
    if (d.getTime() <= now.getTime()) return null
    return { label: `In ${n}${unit}`, until: d, when: formatWhen(d, now) }
  }

  // Standalone clock time: "6pm", "18:30", "9am"
  const clockOnly = parseClock(s)
  if (clockOnly) {
    let d = at(now, 0, clockOnly.h, clockOnly.m)
    if (d.getTime() <= now.getTime()) d = at(now, 1, clockOnly.h, clockOnly.m)
    return { label: formatWhen(d, now), until: d, when: time(d.toISOString()) }
  }

  // Day + optional time: "tomorrow 9am", "fri", "mon 14:00", "tonight"
  if (s === 'tonight' || s === 'evening') {
    const d = at(now, 0, 20)
    if (d.getTime() > now.getTime()) return { label: 'Tonight', until: d, when: '20:00' }
  }

  const parts = s.split(/\s+/)
  const first = parts[0]!
  const rest = parts.slice(1).join(' ').replace(/^at\s+/, '')
  const parsedTime = rest ? parseClock(rest) : { h: morningHour, m: 0 }
  if (!parsedTime) return null

  if (first === 'today') {
    const d = at(now, 0, parsedTime.h, parsedTime.m)
    if (d.getTime() <= now.getTime()) return null
    return { label: `Today at ${time(d.toISOString())}`, until: d, when: time(d.toISOString()) }
  }

  if (first === 'tomorrow' || first === 'tmr') {
    const d = at(now, 1, parsedTime.h, parsedTime.m)
    return { label: 'Tomorrow', until: d, when: formatWhen(d, now) }
  }

  if (first in WEEKDAYS) {
    const targetDay = WEEKDAYS[first]!
    let delta = (targetDay - now.getDay() + 7) % 7
    let d = at(now, delta, parsedTime.h, parsedTime.m)
    if (d.getTime() <= now.getTime()) {
      delta += 7
      d = at(now, delta, parsedTime.h, parsedTime.m)
    }
    return { label: `${weekday(d)} ${time(d.toISOString())}`, until: d, when: formatWhen(d, now) }
  }

  return null
}
