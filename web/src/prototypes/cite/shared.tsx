import { Button } from '@ui-sdk/react/button'
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'

import { Back, MoreIcon } from '../../components/Icons'
import { Prose } from '../../components/Prose'
import { referenceLine } from '../../lib/reference'

export const ENTRY = {
  id: 412,
  title: 'Two PRs need you before standup; the checkout flake is the retry wrapper',
}

export const BODY_HTML = `
<h2>Needs you this morning</h2>
<p>Marta's PR on the export flow is ready for a second review. She changed the CSV writer to stream rows instead of buffering the whole sheet, which fixes the timeout on classes over 400 students, but the error path now leaves a half-written file in the bucket when the stream fails midway.</p>
<p>Lena asked for the Q4 numbers before the 15:00 planning call. The dashboard export is broken since Friday's deploy, so pull them from the warehouse query in the Analytics folder instead.</p>
<h2>The checkout flake</h2>
<p>The flaky e2e on checkout is not the payment sandbox. It's the retry wrapper added in November: it retries the whole step, including the click on "Pay", so a slow first response produces two orders and the assertion on the order count fails.</p>
<ul>
<li>Failing 7 of the last 40 runs, always on the second attempt.</li>
<li>Started with the commit that introduced <code>withRetry()</code> around page steps.</li>
<li>Retrying only the network wait, not the click, made 60 runs pass in a row locally.</li>
</ul>
<h2>Worth a look later</h2>
<p>The caching RFC's section 3 proposes per-tenant TTLs. It reads well, but it doesn't say what happens to entries written before a tenant's TTL changes, and that is the case that bit us in the spring.</p>
`

export function citation(quotes: string[], origin = window.location.origin) {
  const blocks = quotes.map((q) =>
    q
      .trim()
      .split(/\n+/)
      .map((line) => `> ${line.trim()}`)
      .join('\n'),
  )
  return `${blocks.join('\n\n')}\n\n— ${referenceLine(ENTRY, origin)}`
}

export function inside(range: Range, el: HTMLElement | null) {
  return !!el && el.contains(range.commonAncestorContainer)
}

/** The current selection while it sits inside `el`, kept in step with selectionchange. */
export function useSelectionIn(el: RefObject<HTMLElement | null>) {
  const [sel, setSel] = useState<{ range: Range; text: string } | null>(null)
  useEffect(() => {
    function onChange() {
      const s = window.getSelection()
      if (!s || s.isCollapsed || s.rangeCount === 0) return setSel(null)
      const range = s.getRangeAt(0)
      const text = s.toString().trim()
      setSel(text && inside(range, el.current) ? { range: range.cloneRange(), text } : null)
    }
    document.addEventListener('selectionchange', onChange)
    return () => document.removeEventListener('selectionchange', onChange)
  }, [el])
  return sel
}

export function useKey(key: string, handler: (e: KeyboardEvent) => void) {
  const ref = useRef(handler)
  ref.current = handler
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey || e.key !== key) return
      const t = e.target as HTMLElement
      if (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return
      ref.current(e)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [key])
}

export function Reader({
  bodyRef,
  overlay,
  side,
}: {
  bodyRef: RefObject<HTMLDivElement | null>
  overlay?: ReactNode
  side?: ReactNode
}) {
  return (
    <main className="en-root pc-root">
      <div className="en-chrome">
        <header className="lg-bar en-bar">
          <div className="lg-bar-left en-bar-left">
            <Button className="en-back-btn">
              <Back />
              <span>Back</span>
            </Button>
            <span className="en-bar-sep" aria-hidden="true">/</span>
            <span className="en-bar-id">#{ENTRY.id} · 2026-12-14</span>
          </div>
          <div className="lg-bar-right en-bar-actions">
            <Button className="icon-btn" aria-label="More entry actions">
              <MoreIcon size={16} />
            </Button>
          </div>
        </header>
        <section className="en-prop-strip" aria-label="Entry properties">
          <div className="en-prop">
            <span className="en-prop-k">From</span>
            <span className="en-prop-v">
              <span className="dot" style={{ background: '#6b7fd7' }} aria-hidden="true" />
              <span className="en-prop-author">daily-briefing</span>
            </span>
          </div>
          <div className="en-prop">
            <span className="en-prop-k">Kind</span>
            <span className="en-prop-v">Report</span>
          </div>
          <div className="en-prop">
            <span className="en-prop-k">Updated</span>
            <time className="en-prop-v en-meta-mono">08:02</time>
          </div>
          <div className="en-prop en-prop-labels">
            <span className="en-prop-k">Labels</span>
            <span className="en-prop-v en-labels">
              <span className="en-label-text">#daily-brief</span>
            </span>
          </div>
        </section>
      </div>
      <div className="en-split">
        <article className="en-main" data-width="normal" data-size="md" data-font="serif">
          <div className="en-measure">
            <div className="en-title-row">
              <h1 className="en-title">{ENTRY.title}</h1>
            </div>
            <div className="en-body pc-body" ref={bodyRef}>
              <Prose html={BODY_HTML} />
              {overlay}
            </div>
          </div>
        </article>
        <aside className="en-side" aria-label="Entry inspector">
          {side ?? (
            <div className="pc-side-static">
              <span className="pc-eyebrow">Margin</span>
              <p className="en-rail-empty">No margin notes yet. Only you write here — agents can read your notes, never reply.</p>
            </div>
          )}
        </aside>
      </div>
    </main>
  )
}
