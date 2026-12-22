import { useNavigate } from '@tanstack/react-router'
import { Button } from '../design-system/primitives/Button/Button'
import { Dialog, DialogBackdrop, DialogCloseButton, DialogContent, DialogTitle } from '../design-system/primitives/Dialog/Dialog'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import { applyQuoteMarks, clearQuoteMarks, type ProseQuote } from '../lib/quote-match'

export interface TocHeading {
  id: string
  level: 1 | 2 | 3
  text: string
}

/** Wraps tables for full-width/scroll layout and assigns deterministic anchor IDs to h1–h3. */
export function prepareProse(rawHtml: string): { html: string; headings: TocHeading[] } {
  if (!rawHtml.trim() || typeof DOMParser === 'undefined') {
    return { html: rawHtml, headings: [] }
  }
  const doc = new DOMParser().parseFromString(rawHtml, 'text/html')
  const headings: TocHeading[] = []
  const used = new Set<string>()

  doc.body.querySelectorAll('h1, h2, h3').forEach((el, idx) => {
    const text = el.textContent?.trim() ?? ''
    if (!text || el.closest('[data-diff="removed"]')) return
    const tag = el.tagName.toLowerCase()
    const level = (tag === 'h1' ? 1 : tag === 'h2' ? 2 : 3) as 1 | 2 | 3
    let id = el.getAttribute('id')
    if (!id) {
      const slug = text
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48)
      const base = slug ? `sec-${slug}` : `sec-${idx + 1}`
      id = base
      let n = 2
      while (used.has(id)) {
        id = `${base}-${n}`
        n += 1
      }
      el.setAttribute('id', id)
    }
    used.add(id)
    headings.push({ id, level, text })
  })

  doc.body.querySelectorAll('table').forEach((table) => {
    if (table.parentElement?.classList.contains('prose-table-wrap')) return
    const wrap = doc.createElement('div')
    wrap.className = 'prose-table-wrap'
    table.parentNode?.insertBefore(wrap, table)
    wrap.appendChild(table)
  })

  doc.body.querySelectorAll('img').forEach((img) => {
    if (!img.hasAttribute('loading')) img.setAttribute('loading', 'lazy')
    if (!img.hasAttribute('decoding')) img.setAttribute('decoding', 'async')
    if (!img.closest('a') && !img.hasAttribute('tabindex')) {
      img.setAttribute('tabindex', '0')
    }
  })

  return { html: doc.body.innerHTML, headings }
}

interface CodePortal {
  id: string
  host: HTMLElement
  code: string
}

interface HeadingPortal {
  id: string
  host: HTMLElement
  headingId: string
  label: string
}

function CodeCopyButton({ code }: { code: string }) {
  const [copied, setCopied] = useState(false)
  const timer = useRef<number | null>(null)

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current)
    },
    [],
  )

  function copy() {
    navigator.clipboard
      ?.writeText(code)
      .then(() => {
        setCopied(true)
        if (timer.current !== null) window.clearTimeout(timer.current)
        timer.current = window.setTimeout(() => setCopied(false), 1600)
      })
      .catch(() => {})
  }

  return (
    <Button
      variant="quiet"
      size="sm"
      className="prose-copy-btn"
      data-copied={copied || undefined}
      aria-label={copied ? 'Copied code' : 'Copy code'}
      onClick={copy}
    >
      {copied ? 'Copied' : 'Copy'}
    </Button>
  )
}

function HeadingAnchorButton({
  headingId,
  label,
  onCopied,
}: {
  headingId: string
  label: string
  onCopied?: () => void
}) {
  const [copied, setCopied] = useState(false)
  const timer = useRef<number | null>(null)

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current)
    },
    [],
  )

  function copy() {
    const url = `${window.location.origin}${window.location.pathname}${window.location.search}#${headingId}`
    navigator.clipboard
      ?.writeText(url)
      .then(() => {
        setCopied(true)
        onCopied?.()
        if (timer.current !== null) window.clearTimeout(timer.current)
        timer.current = window.setTimeout(() => setCopied(false), 1600)
      })
      .catch(() => {})
  }

  return (
    <Button
      variant="quiet"
      size="sm"
      iconOnly
      tone="muted"
      className="prose-anchor-btn"
      data-copied={copied || undefined}
      aria-label={copied ? `Copied link to ${label}` : `Copy link to ${label}`}
      title={copied ? 'Link copied' : 'Copy section link'}
      onClick={copy}
    >
      {copied ? '✓' : '#'}
    </Button>
  )
}

function sameIdSet(a: Set<number>, b: Set<number>) {
  if (a.size !== b.size) return false
  for (const v of a) if (!b.has(v)) return false
  return true
}

// Sanitized HTML from the server. In-page links (footnotes) scroll within the page;
// every other link opens in a new tab, as the server set it.
export function Prose({
  html,
  className = '',
  prepared,
  onToggleCheckbox,
  showCopyAffordances,
  onCopyHeadingLink,
  quotes,
  onMatchedQuotes,
}: {
  html: string
  className?: string
  prepared?: boolean
  onToggleCheckbox?: (index: number) => void
  showCopyAffordances?: boolean
  onCopyHeadingLink?: () => void
  quotes?: ProseQuote[]
  onMatchedQuotes?: (ids: Set<number>) => void
}) {
  const rendered = useMemo(() => (prepared ? html : prepareProse(html).html), [html, prepared])
  const containerRef = useRef<HTMLDivElement>(null)
  const navigate = useNavigate()
  const [codePortals, setCodePortals] = useState<CodePortal[]>([])
  const [headingPortals, setHeadingPortals] = useState<HeadingPortal[]>([])
  const [lightbox, setLightbox] = useState<{ src: string; alt: string } | null>(null)
  const lastMatchedRef = useRef<Set<number>>(new Set())

  const onMatchedRef = useRef(onMatchedQuotes)
  onMatchedRef.current = onMatchedQuotes

  // Sync checkbox interactivity whenever the rendered HTML or editability changes.
  useLayoutEffect(() => {
    const el = containerRef.current
    if (!el) return
    const boxes = el.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')
    boxes.forEach((box, idx) => {
      box.dataset.checkboxIdx = String(idx)
      if (onToggleCheckbox) {
        box.disabled = false
        box.dataset.interactive = ''
      } else {
        box.disabled = true
        delete box.dataset.interactive
      }
    })
  }, [rendered, onToggleCheckbox])

  // Mount portal hosts for code copy buttons and heading anchor links.
  useLayoutEffect(() => {
    const el = containerRef.current
    if (!el || !showCopyAffordances) {
      setCodePortals([])
      setHeadingPortals([])
      return
    }

    const nextCode: CodePortal[] = []
    el.querySelectorAll('pre').forEach((pre, idx) => {
      const codeEl = pre.querySelector('code')
      const codeText = (codeEl ?? pre).textContent ?? ''
      if (!codeText.trim()) return
      pre.classList.add('prose-pre-copyable')
      const host = document.createElement('span')
      host.className = 'prose-code-actions'
      pre.appendChild(host)
      nextCode.push({ id: `code-${idx}`, host, code: codeText })
    })

    const nextHeadings: HeadingPortal[] = []
    el.querySelectorAll<HTMLElement>('h1[id^="sec-"], h2[id^="sec-"], h3[id^="sec-"]').forEach((h, idx) => {
      const headingId = h.getAttribute('id')
      const label = h.textContent?.trim() ?? ''
      if (!headingId || !label) return
      h.classList.add('prose-heading-copyable')
      const host = document.createElement('span')
      host.className = 'prose-heading-anchor'
      h.appendChild(host)
      nextHeadings.push({ id: `sec-${idx}-${headingId}`, host, headingId, label })
    })

    setCodePortals(nextCode)
    setHeadingPortals(nextHeadings)

    return () => {
      nextCode.forEach((p) => p.host.remove())
      nextHeadings.forEach((p) => p.host.remove())
    }
  }, [rendered, showCopyAffordances])

  // Highlight passages referenced by quoted margin notes.
  useLayoutEffect(() => {
    const el = containerRef.current
    if (!el) return
    if (!quotes || quotes.length === 0) {
      clearQuoteMarks(el)
      if (lastMatchedRef.current.size > 0) {
        lastMatchedRef.current = new Set()
        onMatchedRef.current?.(new Set())
      }
      return
    }

    const matched = applyQuoteMarks(el, quotes)
    if (!sameIdSet(matched, lastMatchedRef.current)) {
      lastMatchedRef.current = matched
      onMatchedRef.current?.(matched)
    }

    return () => {
      clearQuoteMarks(el)
    }
  }, [rendered, quotes])

  function onClick(e: React.MouseEvent<HTMLDivElement>) {
    const target = e.target as HTMLElement
    const img = target.closest('img')
    if (img && !target.closest('a')) {
      const src = img.getAttribute('src')
      if (src) {
        e.preventDefault()
        setLightbox({ src, alt: img.getAttribute('alt')?.trim() || 'Attachment' })
        return
      }
    }

    const link = target.closest('a')
    const href = link?.getAttribute('href')
    if (href?.startsWith('#')) {
      e.preventDefault()
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      document.getElementById(href.slice(1))?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' })
      return
    }
    if (
      href?.startsWith('/entries/') &&
      e.button === 0 &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.shiftKey &&
      !e.altKey
    ) {
      const match = /^\/entries\/(\d+)(?:\?([^#]*))?(?:#(.*))?$/.exec(href)
      if (match) {
        e.preventDefault()
        const id = match[1]!
        const qs = match[2] ? new URLSearchParams(match[2]) : null
        const hash = match[3]
        navigate({
          to: '/entries/$id',
          params: { id },
          search: qs?.get('deleted') === '1' ? { deleted: '1' } : {},
          hash: hash || undefined,
        })
      }
    }
  }

  function onChange(e: React.ChangeEvent<HTMLDivElement>) {
    if (!onToggleCheckbox) return
    const target = e.target
    if (target instanceof HTMLInputElement && target.type === 'checkbox' && target.dataset.checkboxIdx !== undefined) {
      const idx = Number(target.dataset.checkboxIdx)
      if (Number.isFinite(idx)) onToggleCheckbox(idx)
    }
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.key !== 'Enter' && e.key !== ' ') return
    const target = e.target as HTMLElement
    if (target.tagName === 'IMG' && !target.closest('a')) {
      const src = target.getAttribute('src')
      if (src) {
        e.preventDefault()
        setLightbox({ src, alt: target.getAttribute('alt')?.trim() || 'Attachment' })
      }
    }
  }

  return (
    <>
      <div
        ref={containerRef}
        className={`prose ${className}`}
        dir="auto"
        onClick={onClick}
        onKeyDown={onKeyDown}
        onChange={onChange}
        dangerouslySetInnerHTML={{ __html: rendered }}
      />
      {codePortals.map((p) => createPortal(<CodeCopyButton code={p.code} />, p.host, p.id))}
      {headingPortals.map((p) =>
        createPortal(
          <HeadingAnchorButton headingId={p.headingId} label={p.label} onCopied={onCopyHeadingLink} />,
          p.host,
          p.id,
        ),
      )}
      <Dialog open={lightbox !== null} onOpenChange={(open) => !open && setLightbox(null)}>
        <DialogBackdrop className="prose-lightbox-backdrop" />
        <DialogContent unstyled className="prose-lightbox-content">
          {lightbox && (
            <>
              <div className="prose-lightbox-head">
                <DialogTitle className="visually-hidden">{lightbox.alt}</DialogTitle>
                <p className="prose-lightbox-title" aria-hidden="true">
                  {lightbox.alt}
                </p>
                <div className="prose-lightbox-actions">
                  <a
                    href={lightbox.src}
                    target="_blank"
                    rel="noreferrer"
                    className="prose-lightbox-open"
                  >
                    Open original
                  </a>
                  <DialogCloseButton className="prose-lightbox-close" aria-label="Close image preview" size="md" />
                </div>
              </div>
              <div className="prose-lightbox-body">
                <img src={lightbox.src} alt={lightbox.alt} className="prose-lightbox-img" />
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
