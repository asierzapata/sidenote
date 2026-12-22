import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { Button } from '../design-system/primitives/Button/Button'
import { EmptyState } from '../design-system/patterns/EmptyState/EmptyState'
import { ListRow, ListRowBody } from '../design-system/patterns/ListRow/ListRow'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '../design-system/primitives/Popover/Popover'
import { SegmentedControl, SegmentedControlItem } from '../design-system/primitives/SegmentedControl/SegmentedControl'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

import { Fingerprint, ScoreChart, ScoreLegend, ScoreReadout, clampView, useMedia, useView, windowOf, zoomAround } from '../components/attention/Score'
import { ScreenTimeView } from '../components/attention/ScreenTimeView'
import { Prose, write, type Line } from '../components/attention/Notes'
import { clock, dayLabel, dur, measures, median, threadName, toDays, type Day, type MeasureKey } from '../lib/activity'
import { PHONE, WALL } from '../lib/breakpoints'
import { MOD } from '../lib/keyboard'
import { useAttention, useScreenTime } from '../lib/queries'
import { Eyebrow } from '../design-system/primitives/Eyebrow/Eyebrow'
import { Kbd } from '../design-system/primitives/Kbd/Kbd'

// Attention: where my time went, read from the Mac's activity events. The score is the
// page and the day's notes are written onto it: each sentence about a moment gets a
// numbered mark on the score, and hovering or picking either one lights the other. The
// days are a filmstrip, down the left on a desk and across the top on a phone.

export const Route = createFileRoute('/attention')({
  validateSearch: (raw: Record<string, unknown>): { day?: string; view?: 'score' | 'screentime' } => ({
    ...(typeof raw.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.day) ? { day: raw.day } : {}),
    ...(raw.view === 'screentime' ? { view: 'screentime' } : {}),
  }),
  component: AttentionPage,
})

const SIX_HOURS = 6 * 3_600_000

const KEYS: [string[], string][] = [
  [['+', '−'], 'Zoom in and out, around the cursor'],
  [['←', '→'], 'Move along the day (⇧ for a whole screen)'],
  [['Home', 'End'], 'Start or end of the day'],
  [['0'], 'Whole day'],
  [['↑', '↓'], 'Next or previous day, same hours'],
  [['n', '⇧N'], 'Next or previous note'],
  [['Esc'], 'Unpin and show the whole day'],
  [['?'], 'This list'],
]

function AttentionPage() {
  const { past, now, threads } = useAttention()
  const days = useMemo(() => {
    const parts = [past.data, now.data].filter((x) => x != null)
    const merged = parts.flatMap((p) => toDays(p.visits, p.metrics))
    // A day read in both (just after midnight) keeps the later read.
    return [...new Map(merged.map((d) => [d.date, d])).values()].sort((a, b) => a.date.localeCompare(b.date))
  }, [past.data, now.data])
  const names = useMemo(() => {
    const byKey = new Map((threads.data?.threads ?? []).map((t) => [t.key, t]))
    const out = new Map<string, string>()
    for (const d of days) for (const k of d.threads) out.set(k, threadName(k, byKey))
    return out
  }, [days, threads.data])

  const loading = (past.isPending || now.isPending) && days.length === 0
  const failed = past.error ?? now.error
  return (
    <div className="at-page">
      {days.length > 0 ? (
        <Attention days={days} names={names} />
      ) : (
        <EmptyState
          title="Attention"
          action={
            failed ? (
              <Button
                variant="primary"
                onClick={() => {
                  void past.refetch()
                  void now.refetch()
                }}
              >
                Try again
              </Button>
            ) : undefined
          }
        >
          {loading
            ? 'Reading the last few weeks…'
            : failed
              ? `Couldn't read your activity: ${failed.message}`
              : 'Nothing yet. Once the Mac tracker sends its first events, each day you spend at the desk shows up here.'}
        </EmptyState>
      )}
    </div>
  )
}

function Attention({ days, names }: { days: Day[]; names: Map<string, string> }) {
  const narrow = useMedia(PHONE)
  const wall = useMedia(WALL)
  const navigate = useNavigate({ from: '/attention' })
  const { day, view: activeView } = Route.useSearch()
  const mode = activeView ?? 'score'
  const found = days.findIndex((x) => x.date === day)
  const index = found === -1 ? days.length - 1 : found
  const d = days[index]!
  const screenTime = useScreenTime(d.date)
  const [metric, setMetric] = useState<MeasureKey>('longest')
  const paras = useMemo(() => write(d, days, names), [d, days, names])
  const lines = useMemo(() => paras.flatMap((p) => p.lines), [paras])
  const [hover, setHover] = useState<string | null>(null)
  const [pinned, setPinned] = useState<string | null>(null)
  const [at, setAt] = useState<number | null>(null)
  const lit = hover ?? pinned
  const m = measures[metric]
  const mid = median(days.map(m.value))

  // Only sentences about a moment get a mark; ones about the whole day stay unnumbered.
  const markers = useMemo(() => {
    const out: { n: number; t: number; id: string }[] = []
    for (const l of lines) {
      if (!l.spans.length || l.spans.length > 12) continue
      const a = Math.min(...l.spans.map((s) => s[0]))
      const b = Math.max(...l.spans.map((s) => s[1]))
      if (b - a > SIX_HOURS) continue
      out.push({ n: out.length + 1, t: a, id: l.id })
    }
    return out
  }, [lines])
  const numbered = new Map(markers.map((mk) => [mk.id, mk.n]))
  const litLine: Line | undefined = lines.find((l) => l.id === lit)
  const [view, setView] = useView(d)
  const zoomed = view[1] - view[0] < d.end - d.start - 1000

  // Pinning a sentence or a mark zooms the score to the moments it means.
  const pick = (id: string) => {
    setHover(null)
    if (pinned === id) {
      setPinned(null)
      return
    }
    setPinned(id)
    setAt(null)
    const line = lines.find((l) => l.id === id)
    if (line) {
      const [a, b] = windowOf(d, line.spans)
      setView(clampView(d, a, b), true)
    }
  }
  // Zoom around the cursor when there is one, so +/− keeps the moment you're reading.
  const anchor = at != null && at >= view[0] && at <= view[1] ? at : (view[0] + view[1]) / 2
  const zoomBy = (factor: number) => setView(zoomAround(d, view, anchor, factor), true)
  const panBy = (fraction: number) => {
    const dt = (view[1] - view[0]) * fraction
    setView(clampView(d, view[0] + dt, view[1] + dt), true)
  }
  const goDay = (i: number) => {
    if (i < 0 || i >= days.length || i === index) return
    navigate({ search: { day: i === days.length - 1 ? undefined : days[i]!.date, view: activeView }, replace: true })
    setPinned(null)
    setHover(null)
    setAt(null)
  }
  const setMode = (next: 'score' | 'screentime') => {
    navigate({ search: { day, view: next === 'score' ? undefined : 'screentime' }, replace: true })
  }
  const goNote = (step: 1 | -1) => {
    if (!markers.length) return
    const i = markers.findIndex((mk) => mk.id === pinned)
    const next = markers[i === -1 ? (step === 1 ? 0 : markers.length - 1) : (i + step + markers.length) % markers.length]!
    setPinned(null)
    pick(next.id)
  }
  const [keysOpen, setKeysOpen] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable || e.metaKey || e.ctrlKey || e.altKey) return
      // A dialog or the palette owns the keyboard while it's open.
      if (document.querySelector('[aria-modal="true"]')) return
      const step = e.shiftKey ? 1 : 0.25
      const handled = (() => {
        switch (e.key) {
          case '+':
          case '=':
            zoomBy(0.5)
            return true
          case '-':
          case '_':
            zoomBy(2)
            return true
          case '0':
          case 'Escape':
            if (keysOpen) return false
            setPinned(null)
            setView([d.start, d.end], true)
            return true
          case 'ArrowLeft':
          case 'h':
            panBy(-step)
            return true
          case 'ArrowRight':
          case 'l':
            panBy(step)
            return true
          case 'Home':
            setView(clampView(d, d.start, d.start + (view[1] - view[0])), true)
            return true
          case 'End':
            setView(clampView(d, d.end - (view[1] - view[0]), d.end), true)
            return true
          case 'ArrowUp':
          case 'k':
          case ']':
            goDay(index + 1)
            return true
          case 'ArrowDown':
          case 'j':
          case '[':
            goDay(index - 1)
            return true
          case 'n':
            goNote(1)
            return true
          case 'N':
            goNote(-1)
            return true
          case '?':
            setKeysOpen((o) => !o)
            return true
          default:
            return false
        }
      })()
      if (handled) e.preventDefault()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  })

  const film = useRef<HTMLDivElement | null>(null)
  useLayoutEffect(() => {
    const el = film.current?.querySelector<HTMLElement>('[data-selected]')
    el?.scrollIntoView({ block: 'nearest', inline: 'center' })
  }, [index, narrow])

  const gutter = narrow ? 92 : wall ? 170 : 130
  return (
    <div className="an">
      <aside className="an-film">
        <div className="an-film-head">
          <SegmentedControl value={metric} onValueChange={(v) => v && setMetric(v as MeasureKey)} aria-label="Measure" size="sm">
            {(Object.keys(measures) as MeasureKey[]).map((k) => (
              <SegmentedControlItem key={k} value={k}>
                {measures[k].short}
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
          <div className="an-film-mid">median {m.format(mid)}</div>
        </div>
        <div className="an-film-list" ref={film}>
          {[...days].reverse().map((x) => {
            const v = m.value(x)
            const good = m.better === 'high' ? v >= mid : v <= mid
            const monday = new Date(`${x.date}T12:00:00`).getDay() === 1
            return (
              <div key={x.date} className="an-frame-cell" data-week={monday || undefined}>
                <ListRow selected={x.date === d.date} onClick={() => goDay(days.indexOf(x))}>
                  <span className="an-frame-day">{x.isToday ? 'Today' : dayLabel(x.date, 'short')}</span>
                  <ListRowBody>
                    <span className="an-frame-v" data-good={good || undefined}>
                      {m.format(v)}
                    </span>
                    <Fingerprint d={x} height={wall ? 20 : 14} />
                  </ListRowBody>
                </ListRow>
              </div>
            )
          })}
        </div>
      </aside>

      <main className="an-main">
        <div className="an-head">
          <h1 className="an-title">{d.isToday ? `Today, ${dayLabel(d.date).replace(/^\w+ /, '')}` : dayLabel(d.date)}</h1>
          <SegmentedControl
            value={mode}
            onValueChange={(v) => v && setMode(v as 'score' | 'screentime')}
            aria-label="Attention view"
            size="sm"
          >
            <SegmentedControlItem value="score">Score</SegmentedControlItem>
            <SegmentedControlItem value="screentime">Screen Time</SegmentedControlItem>
          </SegmentedControl>
        </div>
        {mode === 'screentime' ? (
          <ScreenTimeView
            data={screenTime.data}
            loading={screenTime.isPending}
            error={screenTime.error}
            onRetry={() => void screenTime.refetch()}
          />
        ) : (
          <>
        <div className="an-score">
          <div className="an-zoombar">
            <span className="an-range">
              {zoomed ? (
                <>
                  {clock(view[0])}–{clock(view[1])} <span className="an-range-dim">· {dur((view[1] - view[0]) / 1000)}</span>
                </>
              ) : (
                <>
                  Whole day <span className="an-range-dim">· {clock(d.start)}–{clock(d.end)}</span>
                </>
              )}
            </span>
            <span className="an-zoom-hint">{narrow ? 'Pinch or tap a sentence to zoom' : `Drag across the score to zoom · ${MOD} scroll or pinch · ? for keys`}</span>
            <span className="an-zoom-btns">
              <Button variant="quiet" size="sm" iconOnly aria-label="Zoom out" disabled={!zoomed} onClick={() => zoomBy(2)}>
                −
              </Button>
              <Button variant="quiet" size="sm" iconOnly aria-label="Zoom in" disabled={view[1] - view[0] <= 5 * 60_000 + 1} onClick={() => zoomBy(0.5)}>
                +
              </Button>
              <Button variant="quiet" size="sm" disabled={!zoomed} onClick={() => setView([d.start, d.end], true)}>
                Whole day
              </Button>
              {!narrow && (
                <Popover open={keysOpen} onOpenChange={setKeysOpen}>
                  <PopoverTrigger render={<Button variant="quiet" size="sm" iconOnly />} aria-label="Keyboard shortcuts">
                    ?
                  </PopoverTrigger>
                  <PopoverContent side="bottom" align="end" sideOffset={6} className="an-keys">
                    <PopoverTitle className="an-keys-title" render={<Eyebrow render={<h2 />} />}>Keyboard</PopoverTitle>
                    <dl className="an-keys-list">
                      {KEYS.map(([k, what]) => (
                        <div key={what}>
                          <dt>
                            {k.map((key) => (
                              <Kbd key={key} size="md">{key}</Kbd>
                            ))}
                          </dt>
                          <dd>{what}</dd>
                        </div>
                      ))}
                    </dl>
                  </PopoverContent>
                </Popover>
              )}
            </span>
          </div>
          <ScoreChart
            d={d}
            names={names}
            from={view[0]}
            to={view[1]}
            onView={setView}
            lit={litLine?.spans}
            at={at}
            onAt={setAt}
            markers={markers}
            litMarker={lit}
            onMarker={setHover}
            onMarkerPick={pick}
            gutter={gutter}
            row={narrow ? 26 : wall ? 58 : 34}
          />
          {(!narrow || at != null) && (
            <ScoreReadout d={d} names={names} at={at} indent={narrow ? 0 : gutter} hint="Hover the score, a numbered mark, or a sentence. Click one to pin it." />
          )}
        </div>
        <div className="an-notes">
          <Prose paras={paras} lit={lit} onLit={(l) => setHover(l?.id ?? null)} onPick={(l) => pick(l.id)} numbered={numbered} />
        </div>
        <ScoreLegend />
          </>
        )}
      </main>
    </div>
  )
}
