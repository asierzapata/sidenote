import { useMemo } from 'react'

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

  return { html: doc.body.innerHTML, headings }
}

// Sanitized HTML from the server. In-page links (footnotes) scroll within the page;
// every other link opens in a new tab, as the server set it.
export function Prose({
  html,
  className = '',
  prepared,
}: {
  html: string
  className?: string
  prepared?: boolean
}) {
  const rendered = useMemo(() => (prepared ? html : prepareProse(html).html), [html, prepared])

  function onClick(e: React.MouseEvent<HTMLDivElement>) {
    const link = (e.target as HTMLElement).closest('a')
    const href = link?.getAttribute('href')
    if (!href?.startsWith('#')) return
    e.preventDefault()
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    document.getElementById(href.slice(1))?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' })
  }

  return <div className={`prose ${className}`} dir="auto" onClick={onClick} dangerouslySetInnerHTML={{ __html: rendered }} />
}
