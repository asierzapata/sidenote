// Sanitized HTML from the server. In-page links (footnotes) scroll within the page;
// every other link opens in a new tab, as the server set it.

export function Prose({ html, className = '' }: { html: string; className?: string }) {
  function onClick(e: React.MouseEvent<HTMLDivElement>) {
    const link = (e.target as HTMLElement).closest('a')
    const href = link?.getAttribute('href')
    if (!href?.startsWith('#')) return
    e.preventDefault()
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    document.getElementById(href.slice(1))?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' })
  }
  return <div className={`prose ${className}`} onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />
}
