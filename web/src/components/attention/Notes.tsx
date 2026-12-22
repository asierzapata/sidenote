import type { ReactNode } from 'react'

import { clock, dur, median, type Day, type Visit } from '../../lib/activity'
import { Eyebrow } from '../../design-system/primitives/Eyebrow/Eyebrow'

// The day read back as a few short paragraphs. Every sentence is computed from the
// derivation, never written by an agent, and carries the moments it talks about, so the
// score can light them up and the prose can always be checked against the record.

export type Line = { id: string; text: ReactNode; spans: [number, number][] }
export type Para = { heading: string; lines: Line[] }

const N = ({ children }: { children: ReactNode }) => <span className="px-n">{children}</span>

const span = (v: { start: number; end: number }): [number, number] => [v.start, v.end]
const plural = (n: number, one: string, many = `${one}s`) => (n === 1 ? one : many)

/** The thread with the most time inside [from, to), if any. */
function lead(visits: Visit[], from: number, to: number) {
  const time = new Map<string, number>()
  for (const v of visits) {
    if (!v.thread) continue
    const s = (Math.min(v.end, to) - Math.max(v.start, from)) / 1000
    if (s > 0) time.set(v.thread, (time.get(v.thread) ?? 0) + s)
  }
  const best = [...time.entries()].sort((a, b) => b[1] - a[1])[0]
  return best && best[1] >= 60 ? { thread: best[0], seconds: best[1] } : null
}

export function write(d: Day, history: Day[], names: Map<string, string>): Para[] {
  const name = (k: string) => <b>{names.get(k) ?? k}</b>
  const onThreads = d.visits.filter((v) => v.thread)
  const awaySeconds = d.away.reduce((s, a) => s + (a.end - a.start) / 1000, 0)
  const weekday = new Date(`${d.date}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'long' })
  const same = history.filter((h) => h.date !== d.date && new Date(`${h.date}T12:00:00`).getDay() === new Date(`${d.date}T12:00:00`).getDay())
  const paras: Para[] = []

  // The shape of it: when, and which threads held the two halves.
  const noon = new Date(`${d.date}T13:00:00`).getTime()
  const morning = d.start < noon ? lead(d.visits, d.start, Math.min(noon, d.end)) : null
  const afternoon = d.end > noon ? lead(d.visits, Math.max(noon, d.start), d.end) : null
  const spansOf = (thread: string, from: number, to: number) => onThreads.filter((v) => v.thread === thread && v.end > from && v.start < to).map(span)
  const shape: Line[] = [
    {
      id: 'desk',
      text: (
        <>
          You were at the desk from <N>{clock(d.start)}</N> to <N>{clock(d.end)}</N>
          {d.isToday ? ' so far' : ''}
          {awaySeconds >= 60 ? (
            <>
              , with <N>{dur(awaySeconds)}</N> away
            </>
          ) : null}
          .
        </>
      ),
      spans: [[d.start, d.end]],
    },
  ]
  if (morning)
    shape.push({
      id: 'morning',
      text: (
        <>
          The morning belonged to {name(morning.thread)}, <N>{dur(morning.seconds)}</N> of it.
        </>
      ),
      spans: spansOf(morning.thread, d.start, noon),
    })
  if (afternoon)
    shape.push({
      id: 'afternoon',
      text:
        afternoon.thread === morning?.thread ? (
          <>
            It kept the afternoon too, another <N>{dur(afternoon.seconds)}</N>.
          </>
        ) : (
          <>
            {morning ? 'After lunch, ' : 'The afternoon went to '}
            {name(afternoon.thread)}
            {morning ? ' took over with ' : ', '}
            <N>{dur(afternoon.seconds)}</N>.
          </>
        ),
      spans: spansOf(afternoon.thread, noon, d.end),
    })
  paras.push({ heading: 'The shape of it', lines: shape })

  // Focus: the longest stretch, the most scattered hour, and the switches.
  const focus: Line[] = []
  const longest = [...onThreads].sort((a, b) => b.end - b.start - (a.end - a.start))[0]
  if (longest) {
    const s = (longest.end - longest.start) / 1000
    const usual = median(same.map((h) => h.metrics?.longest_span_seconds ?? 0).filter(Boolean))
    focus.push({
      id: 'longest',
      text: (
        <>
          The longest stretch without leaving was <N>{dur(s)}</N> on {name(longest.thread!)}, from <N>{clock(longest.start)}</N>.
          {usual > 0 && (
            <>
              {' '}
              {s > usual * 1.15
                ? `That's longer than your usual ${weekday} (${dur(usual)}).`
                : s < usual * 0.85
                  ? `Your usual ${weekday} has one of ${dur(usual)}.`
                  : `About what a ${weekday} usually holds.`}
            </>
          )}
        </>
      ),
      spans: [span(longest)],
    })
  }
  const hourly = new Map<number, number>()
  for (const v of d.visits) {
    const h = new Date(v.start).getHours()
    hourly.set(h, (hourly.get(h) ?? 0) + 1)
  }
  const busiest = [...hourly.entries()].sort((a, b) => b[1] - a[1])[0]
  if (busiest && busiest[1] >= 6) {
    const from = new Date(`${d.date}T${String(busiest[0]).padStart(2, '0')}:00:00`).getTime()
    focus.push({
      id: 'busy',
      text: (
        <>
          The most scattered hour was <N>{clock(from)}</N> to <N>{clock(from + 3_600_000)}</N>: <N>{busiest[1]}</N> changes of place, one every{' '}
          <N>{dur(3600 / busiest[1])}</N>.
        </>
      ),
      spans: [[from, from + 3_600_000]],
    })
  }
  const usualSwitches = median(same.map((h) => h.switches).filter(Boolean))
  focus.push({
    id: 'switches',
    text: (
      <>
        Across the day you switched <N>{d.switches}</N> {plural(d.switches, 'time')}
        {usualSwitches && !d.isToday ? (
          <>
            , {d.switches > usualSwitches * 1.15 ? 'more than' : d.switches < usualSwitches * 0.85 ? 'fewer than' : 'close to'} a usual {weekday}'s <N>{usualSwitches}</N>
          </>
        ) : null}
        .
      </>
    ),
    spans: d.visits.map((v) => [v.start, v.start + 20_000] as [number, number]),
  })
  paras.push({ heading: 'Focus', lines: focus })

  // The agents: how long they waited on me, and what my visits to threads were.
  const agents: Line[] = []
  const waited = new Map<string, number>()
  for (const w of d.waits) waited.set(w.thread, (waited.get(w.thread) ?? 0) + (w.end - w.start) / 1000)
  const totalWait = [...waited.values()].reduce((a, b) => a + b, 0)
  const worst = [...waited.entries()].sort((a, b) => b[1] - a[1])[0]
  const worstSpan = worst && [...d.waits].filter((w) => w.thread === worst[0]).sort((a, b) => b.end - b.start - (a.end - a.start))[0]
  agents.push({
    id: 'waiting',
    text:
      totalWait < 60 ? (
        <>No agent waited on you for as much as a minute.</>
      ) : (
        <>
          Agents waited on you for <N>{dur(totalWait)}</N> while you were at the desk.
          {worst && waited.size > 1 && (
            <>
              {' '}
              {name(worst[0])} waited longest, <N>{dur(worst[1])}</N> in all
              {worstSpan && worstSpan.end - worstSpan.start >= 120_000 && (
                <>
                  , once for <N>{dur((worstSpan.end - worstSpan.start) / 1000)}</N> from <N>{clock(worstSpan.start)}</N>
                </>
              )}
              .
            </>
          )}
        </>
      ),
    spans: d.waits.map(span),
  })
  const q = { orchestration: 0, deferral: 0, self_directed: 0, polling: 0 }
  for (const v of onThreads) if (v.quadrant) q[v.quadrant]++
  if (onThreads.length > 0)
    agents.push({
      id: 'quadrants',
      text: (
        <>
          Of <N>{onThreads.length}</N> {plural(onThreads.length, 'visit')} to a thread, <N>{q.self_directed}</N> started work nobody had asked for, <N>{q.orchestration}</N>{' '}
          answered an agent that asked, and <N>{q.polling}</N> {plural(q.polling, 'was a check', 'were checks')} on an agent where you did nothing.
          {q.deferral > 0 && (
            <>
              {' '}
              <N>{q.deferral}</N> {plural(q.deferral, 'time')} you looked at one that was asking and left it.
            </>
          )}
        </>
      ),
      spans: onThreads.filter((v) => v.quadrant === 'polling').map(span),
    })
  paras.push({ heading: 'The agents', lines: agents })

  // Pulls: what notifications took me somewhere.
  const slack = d.visits.filter((v) => v.pulledBy === 'slack')
  const byAgent = d.visits.filter((v) => v.pulledBy === 'agent')
  const outOfThread = slack.filter((v) => v.interrupted).length
  paras.push({
    heading: 'Pulls',
    lines: [
      {
        id: 'slack',
        text:
          slack.length > 0 ? (
            <>
              Slack pulled you away <N>{slack.length}</N> {plural(slack.length, 'time')}
              {outOfThread > 0 ? (
                <>
                  , <N>{outOfThread}</N> of them out of a thread
                </>
              ) : null}
              .
            </>
          ) : (
            <>Slack didn't pull you away once.</>
          ),
        spans: slack.map(span),
      },
      {
        id: 'agentpull',
        text:
          byAgent.length > 0 ? (
            <>
              An agent's notification pulled you across <N>{byAgent.length}</N> {plural(byAgent.length, 'time')}.
            </>
          ) : (
            <>No agent's notification pulled you across.</>
          ),
        spans: byAgent.map(span),
      },
    ],
  })
  return paras
}

/** The prose, numbered where a sentence points at a mark on the score. */
export function Prose({
  paras,
  lit,
  onLit,
  onPick,
  numbered,
}: {
  paras: Para[]
  lit: string | null
  onLit: (l: Line | null) => void
  onPick: (l: Line) => void
  numbered: Map<string, number>
}) {
  return (
    <>
      {paras.map((p) => (
        <section key={p.heading} className="px-section">
          <Eyebrow render={<h2 />} className="px-h">{p.heading}</Eyebrow>
          <p className="px-p">
            {p.lines.map((l) => (
              <span
                key={l.id}
                className="px-line"
                data-lit={lit === l.id || undefined}
                data-pick
                tabIndex={0}
                onPointerEnter={(e) => e.pointerType === 'mouse' && onLit(l)}
                onPointerLeave={(e) => e.pointerType === 'mouse' && onLit(null)}
                onFocus={() => onLit(l)}
                onBlur={() => onLit(null)}
                onClick={() => onPick(l)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    onPick(l)
                  }
                }}
              >
                {numbered.has(l.id) && <sup className="px-num">{numbered.get(l.id)}</sup>}
                {l.text}{' '}
              </span>
            ))}
          </p>
        </section>
      ))}
    </>
  )
}
