// Attention: the activity read API (src/activity/, docs/activity.md) and what the
// Attention page builds from it. The server derives visits, waits, time away and runs;
// this file only reshapes them for drawing, names things, and groups them by day.

import { localDay } from './format'

// ── The API ────────────────────────────────────────────────────────────────────

export type Quadrant = 'orchestration' | 'deferral' | 'self_directed' | 'polling'
export type Presence = 'idle' | 'locked' | 'asleep' | 'paused'
export type Notification = 'notification:slack' | 'notification:claude' | 'notification:mail' | 'notification:calendar' | 'notification:other'

export interface ApiVisit {
  thread: string | null
  surface: { app: string; category: 'terminal' | 'browser' | 'comms' | 'editor' | 'other'; ref?: { type: string; id: string } | null }
  start: string
  end: string
  seconds: number
  clipped_start: boolean
  asked: boolean
  acted: string[]
  quadrant: Quadrant | null
  glance: boolean
  triggered_by: Notification | null
  interrupted: string | null
}

export interface ApiSpan {
  thread: string
  start: string
  end: string
}

export interface ApiVisits {
  from: string
  to: string
  visits: ApiVisit[]
  waits: ApiSpan[]
  away: { presence: Presence; start: string; end: string }[]
  runs: ApiSpan[]
}

export interface ApiThread {
  key: string
  repo: string
  worktree: string
  branch: string
  stack: string | null
  rex_session: string | null
  label: string | null
}

export interface ApiDayMetrics {
  key: string | null
  active_seconds: number
  visits: Record<Quadrant | 'no_thread', number>
  glances: number
  interruptions: number
  /** Changes of place, counted by the server (metrics.rs, SWITCH_GAP). */
  switches: number
  waiting_on_me: { total_seconds: number; worst_seconds: number }
  longest_span_seconds: number
}

export interface ApiMetrics {
  groups: ApiDayMetrics[]
}

export type ScreenTimeDevice = 'mac' | 'iphone' | 'ipad' | 'other'
export type ScreenTimeSpanKind = 'app' | 'web'

export interface ApiScreenTimeSpan {
  id: string
  device: ScreenTimeDevice
  device_model: string | null
  kind: ScreenTimeSpanKind
  target: string
  category: 'terminal' | 'browser' | 'comms' | 'editor' | 'other'
  start: string
  end: string
  seconds: number
}

export interface ApiScreenTime {
  from: string
  to: string
  spans: ApiScreenTimeSpan[]
  summary: {
    total_seconds: number
    by_device: { device: ScreenTimeDevice; seconds: number }[]
    by_target: {
      kind: ScreenTimeSpanKind
      target: string
      category: 'terminal' | 'browser' | 'comms' | 'editor' | 'other'
      device: ScreenTimeDevice
      seconds: number
    }[]
  }
}

// ── What the page draws ─────────────────────────────────────────────────────────

export type Pull = 'slack' | 'agent' | 'mail' | 'calendar' | 'other'

export interface Visit {
  /** Its index in the day, so the previous visit is `visits[id - 1]`. */
  id: number
  thread: string | null
  /** A readable name for where it happened: the app, for visits off a thread. */
  surface: string
  start: number
  end: number
  asked: boolean
  acted: boolean
  quadrant: Quadrant | null
  glance: boolean
  pulledBy: Pull | null
  interrupted: boolean
}

export interface Span {
  thread: string
  start: number
  end: number
}

export interface Away {
  presence: Presence
  start: number
  end: number
}

export interface Day {
  /** YYYY-MM-DD, my time. */
  date: string
  /** From the first visit to the last: the time at the desk the score spans. */
  start: number
  end: number
  visits: Visit[]
  waits: Span[]
  runs: Span[]
  away: Away[]
  /** Thread keys in the order they first appear, with a letter each. */
  threads: string[]
  /** Server metrics for the day, when there are any. */
  metrics: ApiDayMetrics | null
  /** Changes of place, from the server's metrics. */
  switches: number
  isToday: boolean
}

const ms = (s: string) => new Date(s).getTime()

const PULLS: Record<Notification, Pull> = {
  'notification:slack': 'slack',
  'notification:claude': 'agent',
  'notification:mail': 'mail',
  'notification:calendar': 'calendar',
  'notification:other': 'other',
}

const APPS: Record<string, string> = {
  'com.tinyspeck.slackmacgap': 'Slack',
  'com.apple.safari': 'Safari',
  'com.apple.mail': 'Mail',
  'com.apple.ical': 'Calendar',
  'com.superlogical.rex': 'Rex',
  'com.asierzapata.sidenote-activity': 'Sidenote Activity',
  'com.apple.systempreferences': 'Settings',
  'com.apple.finder': 'Finder',
  'com.apple.notes': 'Notes',
  'com.google.chrome': 'Chrome',
  'com.microsoft.vscode': 'VS Code',
  'com.spotify.client': 'Spotify',
  'us.zoom.xos': 'Zoom',
  'com.linear': 'Linear',
  'com.figma.desktop': 'Figma',
  'notion.id': 'Notion',
}

/** A bundle id or site as a short name: a known app, or the id's last word. */
export function appName(app: string) {
  const known = APPS[app.toLowerCase()]
  if (known) return known
  if (app.includes('.') && !app.includes(' ') && app.split('.').length > 2) {
    const last = app.split('.').pop()!.replace(/[-_]/g, ' ')
    return last.charAt(0).toUpperCase() + last.slice(1)
  }
  return app
}

/** A thread's short name: its stack, else its branch, else (on main) its repo. */
export function threadName(key: string, threads: Map<string, ApiThread>) {
  const t = threads.get(key)
  if (!t) return key.split('@').pop() ?? key
  if (t.stack) return t.stack
  if (t.branch && t.branch !== 'main' && t.branch !== 'master') return t.branch
  return t.repo
}

export const markOf = (day: Day, key: string) => String.fromCharCode(65 + Math.max(0, day.threads.indexOf(key)))

// A visit that began before the read is left to the day it began in, as the server's
// counts do, so a window left open overnight doesn't start the next day at midnight.
function toVisits(api: ApiVisit[]): Omit<Visit, 'id'>[] {
  return api.filter((v) => !v.clipped_start).map((v) => ({
    thread: v.thread,
    surface: appName(v.surface.app),
    start: ms(v.start),
    end: ms(v.end),
    asked: v.asked,
    acted: v.acted.length > 0,
    quadrant: v.quadrant,
    glance: v.glance,
    pulledBy: v.triggered_by ? PULLS[v.triggered_by] : null,
    interrupted: v.interrupted != null,
  }))
}

/** Splits one read into days, my time, keeping only days with something on screen. */
export function toDays(read: ApiVisits, metrics: ApiDayMetrics[], now = Date.now()): Day[] {
  const today = localDay(new Date(now))
  const byDay = new Map<string, Omit<Visit, 'id'>[]>()
  for (const v of toVisits(read.visits)) {
    const key = localDay(new Date(v.start))
    if (!byDay.has(key)) byDay.set(key, [])
    byDay.get(key)!.push(v)
  }
  const metricsByDay = new Map(metrics.map((m) => [m.key, m]))
  const out: Day[] = []
  for (const [date, raw] of [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const visits: Visit[] = raw.sort((a, b) => a.start - b.start).map((v, id) => ({ ...v, id }))
    const start = visits[0]!.start
    const end = Math.max(...visits.map((v) => v.end), start + 60_000)
    const inside = <T extends { start: string; end: string }>(xs: T[]) =>
      xs.filter((x) => ms(x.end) > start && ms(x.start) < end).map((x) => ({ ...x, start: Math.max(start, ms(x.start)), end: Math.min(end, ms(x.end)) }))
    const threads: string[] = []
    for (const v of visits) if (v.thread && !threads.includes(v.thread)) threads.push(v.thread)
    const waits = inside(read.waits)
    const runs = inside(read.runs)
    for (const s of [...runs, ...waits]) if (!threads.includes(s.thread)) threads.push(s.thread)
    out.push({
      date,
      start,
      end,
      visits,
      waits,
      runs,
      away: inside(read.away),
      threads,
      metrics: metricsByDay.get(date) ?? null,
      switches: metricsByDay.get(date)?.switches ?? 0,
      isToday: date === today,
    })
  }
  return out
}

// ── Formatting and measures ─────────────────────────────────────────────────────

export const clock = (t: number) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false })

export function dur(seconds: number) {
  const m = Math.round(seconds / 60)
  if (m < 1) return `${Math.max(1, Math.round(seconds))}s`
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  return m % 60 ? `${h}h ${m % 60}m` : `${h}h`
}

export const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  return s.length ? s[Math.floor(s.length / 2)]! : 0
}

export const dayLabel = (date: string, style: 'long' | 'short' = 'long') =>
  new Date(`${date}T12:00:00`).toLocaleDateString('en-GB', style === 'long' ? { weekday: 'long', day: 'numeric', month: 'long' } : { weekday: 'short', day: 'numeric' })

export type MeasureKey = 'longest' | 'switches' | 'waiting' | 'pulls'

export const measures: Record<MeasureKey, { label: string; short: string; value: (d: Day) => number; format: (n: number) => string; better: 'high' | 'low' }> = {
  longest: { label: 'Longest stretch', short: 'Longest', value: (d) => d.metrics?.longest_span_seconds ?? 0, format: dur, better: 'high' },
  switches: { label: 'Switches', short: 'Switches', value: (d) => d.switches, format: String, better: 'low' },
  waiting: { label: 'Waiting on you', short: 'Waiting', value: (d) => d.metrics?.waiting_on_me.total_seconds ?? 0, format: dur, better: 'low' },
  pulls: { label: 'Pulled away', short: 'Pulled', value: (d) => d.metrics?.interruptions ?? 0, format: String, better: 'low' },
}

// ── Screen Time grouping ───────────────────────────────────────────────────────

export const DEVICE_LABELS: Record<ScreenTimeDevice, string> = {
  mac: 'Mac',
  iphone: 'iPhone',
  ipad: 'iPad',
  other: 'Other',
}

export interface ScreenTimeBlockItem {
  kind: ScreenTimeSpanKind
  target: string
  label: string
  device: ScreenTimeDevice
  seconds: number
}

export interface ScreenTimeBlock {
  start: number
  end: number
  /** Active app seconds in this block (capped at block length for the fill bar). */
  appSeconds: number
  /** Primary item to label the block (longest app, or longest domain if only web spans). */
  primary: ScreenTimeBlockItem
  items: ScreenTimeBlockItem[]
}

/** Groups Screen Time spans into Hindsight-style calendar blocks (15, 30 or 60 minutes). */
export function bucketScreenTime(spans: ApiScreenTimeSpan[], blockMinutes: 15 | 30 | 60): ScreenTimeBlock[] {
  const stepMs = blockMinutes * 60_000
  const buckets = new Map<number, Map<string, ScreenTimeBlockItem>>()

  for (const s of spans) {
    const start = ms(s.start)
    const end = ms(s.end)
    if (end <= start) continue
    const firstBucket = Math.floor(start / stepMs) * stepMs
    for (let b = firstBucket; b < end; b += stepMs) {
      const a = Math.max(start, b)
      const z = Math.min(end, b + stepMs)
      const secs = (z - a) / 1000
      if (secs <= 0) continue
      let items = buckets.get(b)
      if (!items) {
        items = new Map()
        buckets.set(b, items)
      }
      const key = `${s.kind}:${s.device}:${s.target}`
      const prev = items.get(key)
      if (prev) {
        prev.seconds += secs
      } else {
        items.set(key, {
          kind: s.kind,
          target: s.target,
          label: s.kind === 'app' ? appName(s.target) : s.target,
          device: s.device,
          seconds: secs,
        })
      }
    }
  }

  const out: ScreenTimeBlock[] = []
  for (const [start, map] of [...buckets.entries()].sort(([a], [b]) => a - b)) {
    const items = [...map.values()].sort((a, b) => b.seconds - a.seconds || a.label.localeCompare(b.label))
    const apps = items.filter((i) => i.kind === 'app')
    const appSeconds = Math.round(apps.reduce((sum, i) => sum + i.seconds, 0))
    const primary = apps[0] ?? items[0]
    if (!primary) continue
    out.push({ start, end: start + stepMs, appSeconds, primary, items })
  }
  return out
}
