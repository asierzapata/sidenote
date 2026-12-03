// The snooze presets, worked out from the current time on this device.

import { relativeDay, time, weekday } from './format'

export interface Preset {
  label: string
  until: Date
  /** The exact time it resolves to, shown beside the label. */
  when: string
}

function at(base: Date, days: number, hour: number) {
  const d = new Date(base)
  d.setDate(d.getDate() + days)
  d.setHours(hour, 0, 0, 0)
  return d
}

export function presets(now = new Date()): Preset[] {
  const hour = new Date(now.getTime() + 60 * 60_000)
  hour.setSeconds(0, 0)
  const evening = at(now, 0, 18)
  const morning = at(now, 1, 8)
  const monday = at(now, ((8 - now.getDay()) % 7) || 7, 8)
  const list: Preset[] = [{ label: 'In 1 hour', until: hour, when: time(hour.toISOString()) }]
  if (evening.getTime() - now.getTime() > 60 * 60_000) list.push({ label: 'This evening', until: evening, when: '18:00' })
  list.push({ label: 'Tomorrow morning', until: morning, when: `${weekday(morning)} 08:00` })
  list.push({ label: 'Next Monday', until: monday, when: `${relativeDay(monday, now)} 08:00` })
  return list
}
