import { useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'

import { clock, dur, markOf, type Day } from '../../lib/activity'

// The score: one staff per thread, the day left to right, with you, the agents and the
// time away drawn on it. It zooms: the view is a [from, to] window inside the day.

export type Span = [number, number]

const ROW = 34

function useWidth() {
  const ref = useRef<HTMLDivElement | null>(null)
  const [w, setW] = useState(900)
  useLayoutEffect(() => {
    if (!ref.current) return
    const ro = new ResizeObserver(([e]) => setW(Math.round(e!.contentRect.width)))
    ro.observe(ref.current)
    return () => ro.disconnect()
  }, [])
  return [ref, w] as const
}

/** The moments a set of spans covers, with some room either side. */
export function windowOf(d: Day, spans: Span[]): Span {
  if (!spans.length) return [d.start, d.end]
  const a = Math.min(...spans.map((s) => s[0]))
  const b = Math.max(...spans.map((s) => s[1]))
  const pad = Math.max(10 * 60_000, (b - a) * 0.25)
  return [Math.max(d.start, a - pad), Math.min(d.end, b + pad)]
}

export function useMedia(query: string) {
  const [match, setMatch] = useState(() => window.matchMedia(query).matches)
  useLayoutEffect(() => {
    const mq = window.matchMedia(query)
    const on = () => setMatch(mq.matches)
    on()
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [query])
  return match
}

// ── Zoom ──────────────────────────────────────────────────────────────────────
// The view is a [from, to] window inside the day. One rule clamps it: at least five
// minutes wide, never outside the day, and anchored where the gesture happened.

export const MIN_SPAN = 5 * 60_000

export function capture(e: { currentTarget: Element; pointerId: number }) {
  try {
    e.currentTarget.setPointerCapture(e.pointerId)
  } catch {
    // A pointer that is already gone can't be captured; the gesture still works without it.
  }
}
const STEPS = [1, 2, 5, 10, 15, 30, 60, 120].map((m) => m * 60_000)

export function clampView(d: Day, a: number, b: number, anchor = (a + b) / 2): Span {
  const full = d.end - d.start
  const want = b - a
  const span = Math.min(full, Math.max(MIN_SPAN, want))
  let from = want === span ? a : anchor - ((anchor - a) / want) * span
  from = Math.max(d.start, Math.min(d.end - span, from))
  return [from, from + span]
}

export function zoomAround(d: Day, [a, b]: Span, t: number, factor: number): Span {
  return clampView(d, t - (t - a) * factor, t + (b - t) * factor, t)
}

// Eases the shown view toward a target for discrete jumps (buttons, marks, a brush);
// continuous gestures (pinch, wheel, drag) set it directly so it tracks the hand.
export function useView(d: Day) {
  const [shown, setShown] = useState<Span>([d.start, d.end])
  const frame = useRef(0)
  const current = useRef(shown)
  current.current = shown
  const set = (target: Span, animate: boolean) => {
    cancelAnimationFrame(frame.current)
    if (!animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setShown(target)
      return
    }
    const start = current.current
    const t0 = performance.now()
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / 260)
      const e = 1 - Math.pow(1 - p, 3)
      setShown([start[0] + (target[0] - start[0]) * e, start[1] + (target[1] - start[1]) * e])
      if (p < 1) frame.current = requestAnimationFrame(tick)
    }
    frame.current = requestAnimationFrame(tick)
  }
  // Changing day keeps the same hours in view when zoomed, so the same stretch of
  // two days can be compared; at the whole day it simply shows the new whole day.
  const prev = useRef(d)
  useLayoutEffect(() => {
    if (prev.current === d) return
    cancelAnimationFrame(frame.current)
    const [a, b] = current.current
    const old = prev.current
    prev.current = d
    if (b - a >= old.end - old.start - 1000) {
      setShown([d.start, d.end])
      return
    }
    const shift = new Date(`${d.date}T00:00:00`).getTime() - new Date(`${old.date}T00:00:00`).getTime()
    setShown(clampView(d, a + shift, b + shift))
  }, [d])
  return [shown, set] as const
}

type Gesture =
  | { kind: 'brush'; x0: number; x1: number }
  | { kind: 'pan'; x0: number; view: Span; moved: boolean }
  | { kind: 'pinch'; dist: number; view: Span; anchor: number }

export function ScoreChart({
  d,
  from = d.start,
  to = d.end,
  onView,
  lit,
  at,
  onAt,
  markers,
  litMarker,
  onMarker,
  onMarkerPick,
  gutter = 150,
  row = ROW,
  names,
}: {
  d: Day
  names: Map<string, string>
  from?: number
  to?: number
  onView?: (v: Span, animate: boolean) => void
  lit?: Span[] | null
  at?: number | null
  onAt?: (t: number | null) => void
  markers?: { n: number; t: number; id: string }[]
  litMarker?: string | null
  onMarker?: (id: string | null) => void
  onMarkerPick?: (id: string) => void
  gutter?: number
  row?: number
}) {
  const rows = d.threads
  const [ref, W] = useWidth()
  const H = (rows.length + 1) * row
  const span = to - from
  const full = d.end - d.start
  const zoomed = span < full - 1000
  const x = (t: number) => ((t - from) / span) * W
  const rowOf = (thread: string | null) => (thread ? rows.indexOf(thread) : rows.length)
  const mid = (i: number) => i * row + row / 2
  const bar = Math.max(6, Math.round(row * 0.3))
  const pxPerMin = W / (span / 60_000)
  const step = STEPS.find((s) => (s / span) * W >= 64) ?? 3_600_000
  const ticks: number[] = []
  for (let t = Math.ceil(from / step) * step; t < to; t += step) ticks.push(t)
  const inView = <T extends { start: number; end: number }>(xs: T[]) => xs.filter((v) => v.end > from && v.start < to)
  const MARK = markers?.length ? 26 : 0
  const OV = onView ? 26 : 0
  const detail = pxPerMin >= 5

  // Latest values for the native listeners and gestures, which outlive a render.
  const live = useRef({ from, to, d, onView })
  live.current = { from, to, d, onView }
  const gesture = useRef<Gesture | null>(null)
  const touches = useRef(new Map<number, number>())
  const [brush, setBrush] = useState<[number, number] | null>(null)

  const timeAtX = (clientX: number, el: Element) => {
    const r = el.getBoundingClientRect()
    return from + ((clientX - r.left) / r.width) * span
  }

  // Trackpad: pinch (ctrl+wheel) zooms around the cursor, a sideways swipe pans.
  // A plain vertical wheel is left alone so the page still scrolls.
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      const { from: a, to: b, d: day, onView: set } = live.current
      if (!set) return
      const r = el.getBoundingClientRect()
      const t = a + ((e.clientX - r.left) / r.width) * (b - a)
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        set(zoomAround(day, [a, b], t, Math.exp(e.deltaY * 0.012)), false)
      } else if (Math.abs(e.deltaX) > Math.abs(e.deltaY) && b - a < day.end - day.start - 1000) {
        e.preventDefault()
        const dt = (e.deltaX / r.width) * (b - a)
        set(clampView(day, a + dt, b + dt), false)
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [ref])

  const down = (e: ReactPointerEvent<SVGSVGElement>) => {
    capture(e)
    if (e.pointerType === 'mouse') {
      if (e.button !== 0) return
      gesture.current = { kind: 'brush', x0: e.clientX, x1: e.clientX }
      return
    }
    touches.current.set(e.pointerId, e.clientX)
    const xs = [...touches.current.values()]
    if (xs.length === 2 && onView) {
      gesture.current = { kind: 'pinch', dist: Math.abs(xs[0]! - xs[1]!) || 1, view: [from, to], anchor: timeAtX((xs[0]! + xs[1]!) / 2, e.currentTarget) }
    } else if (xs.length === 1) {
      gesture.current = { kind: 'pan', x0: e.clientX, view: [from, to], moved: false }
    }
  }

  const move = (e: ReactPointerEvent<SVGSVGElement>) => {
    const g = gesture.current
    if (e.pointerType === 'mouse') {
      if (g?.kind === 'brush') {
        g.x1 = e.clientX
        const r = e.currentTarget.getBoundingClientRect()
        if (Math.abs(g.x1 - g.x0) > 6) setBrush([Math.min(g.x0, g.x1) - r.left, Math.max(g.x0, g.x1) - r.left])
      } else onAt?.(timeAtX(e.clientX, e.currentTarget))
      return
    }
    if (!touches.current.has(e.pointerId)) return
    touches.current.set(e.pointerId, e.clientX)
    const r = e.currentTarget.getBoundingClientRect()
    if (g?.kind === 'pinch' && onView) {
      const xs = [...touches.current.values()]
      const dist = Math.abs(xs[0]! - xs[1]!) || 1
      const [a, b] = g.view
      const f = g.dist / dist
      onView(clampView(d, g.anchor - (g.anchor - a) * f, g.anchor + (b - g.anchor) * f, g.anchor), false)
    } else if (g?.kind === 'pan') {
      const dx = e.clientX - g.x0
      if (Math.abs(dx) > 6) g.moved = true
      if (g.moved && onView && g.view[1] - g.view[0] < full - 1000) {
        const dt = (-dx / r.width) * (g.view[1] - g.view[0])
        onView(clampView(d, g.view[0] + dt, g.view[1] + dt), false)
      }
    }
  }

  const up = (e: ReactPointerEvent<SVGSVGElement>) => {
    const g = gesture.current
    if (e.pointerType === 'mouse') {
      gesture.current = null
      setBrush(null)
      if (g?.kind === 'brush' && Math.abs(g.x1 - g.x0) > 6 && onView) {
        const a = timeAtX(Math.min(g.x0, g.x1), e.currentTarget)
        const b = timeAtX(Math.max(g.x0, g.x1), e.currentTarget)
        onView(clampView(d, a, b), true)
      } else onAt?.(timeAtX(e.clientX, e.currentTarget))
      return
    }
    touches.current.delete(e.pointerId)
    if (g?.kind === 'pan' && !g.moved) onAt?.(timeAtX(e.clientX, e.currentTarget))
    if (touches.current.size === 0) gesture.current = null
    else if (g?.kind === 'pinch') {
      const [only] = [...touches.current.values()]
      gesture.current = { kind: 'pan', x0: only!, view: [from, to], moved: true }
    }
  }

  return (
    <div className="ps" style={{ gridTemplateColumns: `${gutter}px minmax(0, 1fr)` }}>
      <div className="ps-gutter" style={{ paddingTop: OV + 22 + MARK }}>
        {rows.map((k) => (
          <div key={k} className="ps-name" style={{ height: row }}>
            <span className="ps-mark">{markOf(d, k)}</span>
            <span className="ps-label">{names.get(k) ?? k}</span>
          </div>
        ))}
        <div className="ps-name ps-elsewhere" style={{ height: row }}>
          <span className="ps-mark">·</span>
          <span className="ps-label">Elsewhere</span>
        </div>
      </div>
      <div className="ps-plot" ref={ref}>
        {onView && <Overview d={d} from={from} to={to} W={W} onView={onView} />}
        <svg className="ps-ticks" width={W} height={22} aria-hidden="true">
          {ticks.map((h) => (
            <text key={h} x={x(h)} y={14} textAnchor="middle">
              {clock(h)}
            </text>
          ))}
        </svg>
        {MARK > 0 && (
          <svg className="ps-markers" width={W} height={MARK} aria-label="Note markers">
            {markers!
              .filter((m) => m.t >= from && m.t <= to)
              .map((m) => (
                <g
                  key={m.id}
                  className="ps-marker"
                  tabIndex={0}
                  aria-label={`Zoom to note ${m.n}`}
                  data-lit={litMarker === m.id || undefined}
                  onPointerEnter={(e) => e.pointerType === 'mouse' && onMarker?.(m.id)}
                  onPointerLeave={(e) => e.pointerType === 'mouse' && onMarker?.(null)}
                  onFocus={() => onMarker?.(m.id)}
                  onBlur={() => onMarker?.(null)}
                  onClick={() => onMarkerPick?.(m.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      onMarkerPick?.(m.id)
                    }
                  }}
                >
                  <circle cx={x(m.t)} cy={12} r={12} className="ps-marker-hit" />
                  <circle cx={x(m.t)} cy={12} r={9} />
                  <text x={x(m.t)} y={12} textAnchor="middle" dominantBaseline="central">
                    {m.n}
                  </text>
                  <line x1={x(m.t)} x2={x(m.t)} y1={21} y2={MARK} />
                </g>
              ))}
          </svg>
        )}
        <svg
          width={W}
          height={H}
          className="ps-svg"
          role="img"
          aria-label="Attention score timeline"
          data-zoomed={zoomed || undefined}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
          onPointerLeave={(e) => e.pointerType === 'mouse' && !gesture.current && onAt?.(null)}
          onDoubleClick={(e) => onView?.(zoomAround(d, [from, to], timeAtX(e.clientX, e.currentTarget), 0.4), true)}
        >
          <defs>
            <pattern id="ps-hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <line x1="0" y1="0" x2="0" y2="5" className="ps-hatch-line" />
            </pattern>
            <clipPath id="ps-clip">
              <rect x={0} y={0} width={W} height={H} />
            </clipPath>
          </defs>
          <g clipPath="url(#ps-clip)">
            {lit?.map(([a, b], i) => (
              <rect key={`lit${i}`} x={x(a)} width={Math.max(2, x(b) - x(a))} y={0} height={H} className="ps-lit" />
            ))}
            {rows.concat('').map((_, i) => (
              <line key={i} x1={0} x2={W} y1={mid(i)} y2={mid(i)} className="ps-staff" />
            ))}
            {ticks.map((h) => (
              <line key={h} x1={x(h)} x2={x(h)} y1={0} y2={H} className="ps-grid" />
            ))}
            {inView(d.away).map((a) => (
              <g key={a.start}>
                <rect x={x(a.start)} width={x(a.end) - x(a.start)} y={0} height={H} fill="url(#ps-hatch)" />
                {x(a.end) - x(a.start) > 44 && (
                  <text x={Math.min(W - 30, Math.max(30, (x(a.start) + x(a.end)) / 2))} y={H - 6} textAnchor="middle" className="ps-away">
                    {a.presence === 'idle' ? 'away' : a.presence}
                  </text>
                )}
              </g>
            ))}
            <g data-dimmed={(lit && lit.length > 0) || undefined} className="ps-ink">
              {inView(d.runs).map((a, i) => (
                <rect key={`r${i}`} x={x(a.start)} width={Math.max(1, x(a.end) - x(a.start))} y={mid(rowOf(a.thread)) + bar / 2} height={3} className="ps-running" />
              ))}
              {inView(d.waits).map((a, i) => {
                const y = mid(rowOf(a.thread))
                const w = Math.max(1, x(a.end) - x(a.start))
                return (
                  <g key={`w${i}`}>
                    <rect x={x(a.start)} width={w} y={y - bar} height={bar * 2} className="ps-waiting" />
                    {detail && w > 90 && (
                      <text x={Math.max(x(a.start), 0) + 6} y={y + 3.5} className="ps-detail">
                        waited {dur((a.end - a.start) / 1000)}
                      </text>
                    )}
                  </g>
                )
              })}
              {inView(d.visits)
                .slice(1)
                .map((v) => {
                  const prev = d.visits[v.id - 1]
                  if (!prev || v.start - prev.end > 60_000) return null
                  const a = rowOf(prev.thread)
                  const b = rowOf(v.thread)
                  if (a === b) return null
                  return <line key={v.id} x1={x(v.start)} x2={x(v.start)} y1={mid(a)} y2={mid(b)} className={v.pulledBy ? 'ps-tie ps-tie-pulled' : 'ps-tie'} />
                })}
              {(() => {
                // Labels only where they fit: inside a bar for threads, under it for
                // other apps, and never on top of the previous label in the same row.
                const lastEnd = new Map<number, number>()
                return inView(d.visits).map((v) => {
                  const on = lit?.some(([a, b]) => v.start < b && v.end > a)
                  const x0 = x(v.start)
                  const w = Math.max(1.5, x(v.end) - x0)
                  const r = rowOf(v.thread)
                  const y = mid(r)
                  let label: string | null = null
                  if (detail) {
                    const text = v.thread ? dur((v.end - v.start) / 1000) : v.surface
                    const need = text.length * 6 + 8
                    const lx = Math.max(x0, 0) + 4
                    const fits = v.thread ? w >= need && bar >= 9 : w >= 24 && lx > (lastEnd.get(r) ?? -Infinity) + 6
                    if (fits) {
                      label = text
                      lastEnd.set(r, lx + need)
                    }
                  }
                  return (
                    <g key={v.id}>
                      <rect
                        x={x0}
                        width={w}
                        y={y - bar / 2}
                        height={bar}
                        data-on={on || undefined}
                        className={v.thread ? (v.acted ? 'ps-you' : 'ps-you ps-you-look') : 'ps-you ps-you-off'}
                      />
                      {label && (
                        <text
                          x={Math.max(x0, 0) + 4}
                          y={v.thread ? y + 3.3 : y + bar / 2 + 11}
                          className={v.thread && v.acted ? 'ps-detail ps-detail-in' : 'ps-detail'}
                        >
                          {label}
                        </text>
                      )}
                      {detail && v.pulledBy && (
                        <text x={x0} y={y - bar / 2 - 4} textAnchor="middle" className="ps-detail ps-pull">
                          {v.pulledBy} ▾
                        </text>
                      )}
                    </g>
                  )
                })
              })()}
            </g>
            {brush && <rect x={brush[0]} width={brush[1] - brush[0]} y={0} height={H} className="ps-brush" />}
            {at != null && <line x1={x(at)} x2={x(at)} y1={0} y2={H} className="ps-playhead" />}
          </g>
        </svg>
      </div>
    </div>
  )
}

// The whole day in miniature above the score, with the window you are looking at.
// Drag the window to pan; press anywhere else to jump there.
function Overview({ d, from, to, W, onView }: { d: Day; from: number; to: number; W: number; onView: (v: Span, animate: boolean) => void }) {
  const full = d.end - d.start
  const ox = (t: number) => ((t - d.start) / full) * W
  const drag = useRef<{ x0: number; view: Span } | null>(null)
  const span = to - from
  const at = (clientX: number, el: Element) => d.start + ((clientX - el.getBoundingClientRect().left) / W) * full
  return (
    <svg
      className="ps-overview"
      width={W}
      height={22}
      data-zoomed={span < full - 1000 || undefined}
      onPointerDown={(e) => {
        capture(e)
        const t = at(e.clientX, e.currentTarget)
        let view: Span = [from, to]
        if (t < from || t > to) {
          view = clampView(d, t - span / 2, t + span / 2)
          onView(view, false)
        }
        drag.current = { x0: e.clientX, view }
      }}
      onPointerMove={(e) => {
        const g = drag.current
        if (!g) return
        const dt = ((e.clientX - g.x0) / W) * full
        onView(clampView(d, g.view[0] + dt, g.view[1] + dt), false)
      }}
      onPointerUp={() => (drag.current = null)}
      onPointerCancel={() => (drag.current = null)}
    >
      {d.visits.map((v) => (
        <rect key={v.id} x={ox(v.start)} width={Math.max(0.8, ox(v.end) - ox(v.start))} y={v.thread ? 4 : 11} height={v.thread ? 14 : 4} className="ps-ov-tick" />
      ))}
      <rect x={0} width={Math.max(0, ox(from))} y={0} height={22} className="ps-ov-shade" />
      <rect x={ox(to)} width={Math.max(0, W - ox(to))} y={0} height={22} className="ps-ov-shade" />
      <rect x={ox(from)} width={Math.max(2, ox(to) - ox(from))} y={0.5} height={21} className="ps-ov-window" />
    </svg>
  )
}

const PULLED: Record<string, string> = { slack: 'Slack', agent: 'an agent', mail: 'Mail', calendar: 'the calendar', other: 'a notification' }

const QUAD: Record<string, string> = {
  orchestration: 'answering an agent that asked',
  deferral: 'looking at an agent that asked and leaving it',
  self_directed: 'starting work nobody asked for',
  polling: 'checking on a running agent',
}

export function ScoreReadout({ d, names, at, hint = 'Move across the score to read a moment.', indent = 150 }: { d: Day; names: Map<string, string>; at: number | null; hint?: string; indent?: number }) {
  const name = (k: string) => names.get(k) ?? k
  let body: ReactNode = <span className="ps-hint">{hint}</span>
  if (at != null) {
    const visit = d.visits.find((v) => v.start <= at && v.end > at)
    const away = d.away.find((a) => a.start <= at && a.end > at)
    const waiting = d.waits.filter((a) => a.start <= at && a.end > at)
    const running = [...new Set(d.runs.filter((a) => a.start <= at && a.end > at).map((a) => a.thread))]
    body = (
      <>
        <span className="ps-readout-time">{clock(at)}</span>
        {away ? (
          <span>Away from the desk.</span>
        ) : visit ? (
          <span>
            You were in <b>{visit.thread ? name(visit.thread) : visit.surface}</b>
            {visit.pulledBy && <> (pulled there by {PULLED[visit.pulledBy]})</>}
            {visit.quadrant && <>, {QUAD[visit.quadrant]}</>}, for {dur((visit.end - visit.start) / 1000)}.
          </span>
        ) : null}
        {waiting.length > 0 && <span>Waiting on you: {waiting.map((a) => `${name(a.thread)} for ${dur((at - a.start) / 1000)}`).join(', ')}</span>}
        <span>
          Running:{' '}
          {running.map(name).join(', ') || 'nothing'}
        </span>
      </>
    )
  }
  return (
    <div className="ps-readout" style={{ marginLeft: indent }} aria-live="polite">
      {body}
    </div>
  )
}

export function ScoreLegend({ indent = 0 }: { indent?: number }) {
  return (
    <div className="ps-legend" style={{ marginLeft: indent }}>
      <span><i className="ps-key ps-key-you" />You, working</span>
      <span><i className="ps-key ps-key-look" />You, only looking</span>
      <span><i className="ps-key ps-key-wait" />Agent waiting on you</span>
      <span><i className="ps-key ps-key-run" />Agent running</span>
      <span><i className="ps-key ps-key-tie" />A switch</span>
    </div>
  )
}

export function Fingerprint({ d, height = 30 }: { d: Day; height?: number }) {
  const x = (t: number) => ((t - d.start) / Math.max(1, d.end - d.start)) * 1000
  return (
    <svg viewBox="0 0 1000 30" preserveAspectRatio="none" className="pf" style={{ height }} aria-hidden="true">
      {d.visits.map((v) => (
        <rect key={v.id} x={x(v.start)} width={Math.max(1.2, x(v.end) - x(v.start))} y={v.thread ? 0 : 18} height={v.thread ? 30 : 12} className={v.thread ? 'pf-on' : 'pf-off'} />
      ))}
    </svg>
  )
}

