import { agentColorVar } from './agent-identity'
import type { Author, Entry, EntryEvent } from './api'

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

export const shortDate = (day: string) => {
  const d = dayDate(day)
  return `${DAYS[d.getDay()]!}, ${d.getDate()} ${MONTHS[d.getMonth()]!}`
}

const countFormat = new Intl.NumberFormat()
export const formatCount = (n: number) => countFormat.format(n)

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

/** How a due day reads in a list, and whether it's late. */
export function due(day: string, now = new Date()): { label: string; late: boolean } {
  const diff = daysBetween(now, dayDate(day))
  if (diff < 0) return { label: diff === -1 ? 'Yesterday' : `${-diff} days late`, late: true }
  return { label: relativeDay(dayDate(day), now), late: false }
}

/** Why an entry asks, in two words: urgent, due, or flagged by someone. */
export function askingLabel(e: Entry, now = new Date()) {
  if (e.attention === 'urgent') return 'Urgent'
  if (e.due_asking && e.owner_attention === 'none' && e.agent_attention === 'none' && e.due_on) {
    const { late } = due(e.due_on, now)
    // Only a task can be late: anything else just came back on its day.
    if (e.kind !== 'task') return late ? 'Back' : 'Back today'
    return late ? 'Overdue' : 'Due today'
  }
  return 'Needs you'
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
export const authorColor = (a: Author) => (a.kind === 'agent' ? agentColorVar(a) : 'var(--color-text-tertiary)')

/** `ago` for a narrow column: "5m", "3h". */
export function compactAgo(iso: string | null): string {
  if (!iso) return 'never'
  return ago(iso).replace(' min ago', 'm').replace(' h ago', 'h')
}

/** What a card shows of an entry under its title: its summary, or how its body starts. */
export const excerpt = (e: Entry) => snippet(e.summary || e.body)

/** The first lines of a markdown body as plain text, for a card. */
export function snippet(body: string) {
  return body
    .split('\n')
    .filter((l) => l.trim() && !/^\s*(\||#|```|>\s*\[!|-{3,})/.test(l))
    .slice(0, 3)
    .map((l) => l.replace(/^\s*(?:[-+*]|\d+\.)\s+(?:\[[ xX]\]\s+)?/, ''))
    .join(' ')
    .replace(/\[(.*?)\]\(.*?\)/g, '$1')
    .replace(/[*`>#]/g, '')
    .replace(/(^|\s)_([^_]+)_(?=\s|$)/g, '$1$2')
    .trim()
}

/** Not read yet, or marked unread. What I write starts read; opening or dismissing marks it read. */
export const isUnread = (e: Entry) => !e.read_at

/**
 * Nothing left for me here, so the row is drawn quiet. One rule everywhere: a row is loud
 * while it asks for me, is unread (marking it unread keeps it in front of me), changed since
 * I read it, or is an open task. Snoozed means "not now", so it stays quiet until it wakes.
 */
export const isSettled = (e: Entry) => {
  if (e.asking) return false
  if (e.snoozed_until) return true
  if (isUnread(e)) return false
  if (e.done_at || e.dismissed_at) return true
  if (e.kind === 'task') return false
  return !e.edited_since_read
}

const FIELD_NAMES: Record<string, string> = {
  title: 'the title',
  summary: 'the summary',
  body: 'the body',
  labels: 'the labels',
  due_on: 'the due date',
  kind: 'the kind',
  attention: 'its attention',
  owner_attention: 'your flag',
  done_at: 'whether it is done',
}

/** What an event did, as the history and Days say it: "changed the title". */
export function describe(e: EntryEvent): string {
  const after = e.after ?? {}
  switch (e.action) {
    case 'created':
      return 'wrote this'
    case 'edited': {
      return changedFields(Object.keys(after), after.later_at)
    }
    case 'completed':
      return 'completed it'
    case 'reopened':
      return 'reopened it'
    case 'raised': {
      const level = (after.attention ?? after.owner_attention) as string | undefined
      return level === 'urgent' ? 'raised it to urgent' : 'asked for your attention'
    }
    case 'dismissed':
      return 'dismissed it'
    case 'snoozed':
      return typeof after.snoozed_until === 'string' ? `snoozed it until ${when(after.snoozed_until)}` : 'snoozed it'
    case 'reverted':
      return 'reverted a change'
    case 'deleted':
      return 'deleted it'
    case 'restored':
      return 'restored it'
  }
}

const LEVEL_NAMES: Record<string, string> = { none: 'none', normal: 'needs you', urgent: 'urgent' }

/** The non-body fields a change touched, as short lines: "Labels +incident −deploys". */
export function changeSummary(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  { title = true }: { title?: boolean } = {},
): string[] {
  const lines: string[] = []
  const day = (d: unknown) => (typeof d === 'string' ? shortDate(d) : 'none')
  for (const field of Object.keys(before)) {
    const was = before[field]
    const is = after[field]
    switch (field) {
      case 'title':
        if (title) lines.push(`Title “${String(was ?? '')}” → “${String(is ?? '')}”`)
        break
      case 'labels': {
        const a = Array.isArray(was) ? (was as string[]) : []
        const b = Array.isArray(is) ? (is as string[]) : []
        const parts = [...b.filter((l) => !a.includes(l)).map((l) => `+${l}`), ...a.filter((l) => !b.includes(l)).map((l) => `−${l}`)]
        if (parts.length) lines.push(`Labels ${parts.join(' ')}`)
        break
      }
      case 'due_on':
        lines.push(`Due ${day(was)} → ${day(is)}`)
        break
      case 'kind':
        lines.push(`Kind ${String(was)} → ${String(is)}`)
        break
      case 'done_at':
        lines.push(is ? 'Completed' : 'Reopened')
        break
      case 'later_at':
        lines.push(is ? 'Moved to Later' : 'Brought back from Later')
        break
      case 'attention':
        lines.push(`Attention ${LEVEL_NAMES[String(was)] ?? was} → ${LEVEL_NAMES[String(is)] ?? is}`)
        break
      case 'owner_attention':
        lines.push(`Your flag ${LEVEL_NAMES[String(was)] ?? was} → ${LEVEL_NAMES[String(is)] ?? is}`)
        break
    }
  }
  return lines
}

/** "a", "a and b", "a, b and c". */
export const listOf = (items: string[]) =>
  items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`

/** "changed the title and moved it to Later": what an edit did, from the fields it touched. */
export function changedFields(fields: string[], laterAt: unknown): string {
  const names = fields.map((f) => FIELD_NAMES[f]).filter((n): n is string => !!n)
  const parts = names.length ? [`changed ${listOf(names)}`] : []
  if (fields.includes('later_at')) parts.push(laterAt ? 'moved it to Later' : 'brought it back')
  return listOf(parts) || 'edited this'
}

/** Created, deleted and restored are undone by deleting or restoring, not by revert. */
export const revertable = (e: EntryEvent) => !['created', 'deleted', 'restored'].includes(e.action)

/** "2026-12" as "December 2026". */
export const monthName = (month: string) => {
  const d = dayDate(`${month}-01`)
  return `${LONG_MONTHS[d.getMonth()]!} ${d.getFullYear()}`
}

/** "2026-12" moved by some months: "2027-01". */
export const addMonths = (month: string, n: number) => {
  const d = dayDate(`${month}-01`)
  d.setMonth(d.getMonth() + n)
  return localDay(d).slice(0, 7)
}
