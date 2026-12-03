import type { Author, Entry } from './api'

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const LONG_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const LONG_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

const pad = (n: number) => String(n).padStart(2, '0')

/** A calendar day like "2026-12-05" as a local date at midnight. */
export const dayDate = (day: string) => new Date(`${day}T00:00:00`)

export const localDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

export const weekday = (d: Date) => DAYS[d.getDay()]!

export const time = (iso: string) => {
  const d = new Date(iso)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export const longDate = (day: string) => {
  const d = dayDate(day)
  return `${LONG_DAYS[d.getDay()]!}, ${d.getDate()} ${LONG_MONTHS[d.getMonth()]!}`
}

function daysBetween(from: Date, to: Date) {
  return Math.round((dayDate(localDay(to)).getTime() - dayDate(localDay(from)).getTime()) / 86_400_000)
}

/** "Today", "Tomorrow", "Yesterday", "Fri" within a week, else "5 Dec". */
export function relativeDay(d: Date, now = new Date()) {
  const diff = daysBetween(now, d)
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Tomorrow'
  if (diff === -1) return 'Yesterday'
  if (Math.abs(diff) < 7) return weekday(d)
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() === now.getFullYear() ? '' : ` ${d.getFullYear()}`}`
}

/** "14:20" today, "Tue 14:20" this week, "3 Dec, 14:20" before. */
export function when(iso: string, now = new Date()) {
  const d = new Date(iso)
  const day = relativeDay(d, now)
  return day === 'Today' ? time(iso) : `${day} ${time(iso)}`
}

/** How a task's due day reads in a list, and whether it's late. */
export function due(day: string, now = new Date()): { label: string; late: boolean } {
  const diff = daysBetween(now, dayDate(day))
  if (diff < 0) return { label: diff === -1 ? 'Yesterday' : `${-diff} days late`, late: true }
  return { label: relativeDay(dayDate(day), now), late: false }
}

export function ago(iso: string | null, now = new Date()) {
  if (!iso) return 'never'
  const minutes = Math.round((now.getTime() - new Date(iso).getTime()) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  if (minutes < 24 * 60) return `${Math.round(minutes / 60)} h ago`
  return when(iso, now)
}

export const authorName = (a: Author) => (a.kind === 'agent' ? a.name : a.kind === 'owner' ? 'You' : 'Sidenote')
export const authorColor = (a: Author) => (a.kind === 'agent' ? a.color : 'var(--color-text-tertiary)')

/** The first lines of a markdown body as plain text, for a card. */
export function snippet(body: string) {
  return body
    .split('\n')
    .filter((l) => l.trim() && !/^\s*(\||#|```|>\s*\[!|-{3,})/.test(l))
    .slice(0, 3)
    .map((l) => l.replace(/^\s*(?:[-+*]|\d+\.)\s+(?:\[[ xX]\]\s+)?/, ''))
    .join(' ')
    .replace(/[*_`>#]|\[(.*?)\]\(.*?\)/g, '$1')
    .trim()
}

export const isUnread = (e: Entry) => e.author.kind !== 'owner' && !e.read_at
