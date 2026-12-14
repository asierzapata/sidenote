import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'

import './picker.css'

// Harness chrome from the prototype skill's PICKER.md. Plain <button>s by spec: it is not app UI.
export function Picker({ variants }: { variants: { name: string; render: () => ReactNode }[] }) {
  const initial = Number(new URLSearchParams(location.search).get('v'))
  const [current, setCurrent] = useState(initial >= 1 && initial <= variants.length ? initial - 1 : 0)
  const [mount, setMount] = useState(0)
  const nav = useRef<HTMLElement>(null)
  const items = useRef<(HTMLButtonElement | null)[]>([])
  const highlight = useRef<HTMLSpanElement>(null)

  function setActive(i: number) {
    if (i < 0 || i >= variants.length) return
    setCurrent(i)
    setMount((m) => m + 1)
    const url = new URL(location.href)
    url.searchParams.set('v', String(i + 1))
    history.replaceState(history.state, '', url)
  }

  useLayoutEffect(() => {
    const move = () => {
      const el = items.current[current]
      if (!el || !highlight.current) return
      highlight.current.style.width = el.offsetWidth + 'px'
      highlight.current.style.transform = `translateX(${el.offsetLeft}px)`
    }
    move()
    window.addEventListener('resize', move)
    return () => window.removeEventListener('resize', move)
  }, [current])

  useEffect(() => {
    const id = requestAnimationFrame(() => requestAnimationFrame(() => nav.current?.setAttribute('data-ready', '')))
    return () => cancelAnimationFrame(id)
  }, [])

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable) return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const n = parseInt(e.key, 10)
      if (n >= 1 && n <= variants.length) setActive(n - 1)
      else if (e.key === 'ArrowRight') setActive((current + 1) % variants.length)
      else if (e.key === 'ArrowLeft') setActive((current - 1 + variants.length) % variants.length)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  })

  return (
    <>
      <Fragment key={`${current}-${mount}`}>{variants[current]?.render()}</Fragment>
      <nav className="proto-picker" aria-label="Prototype variants" ref={nav}>
        <span className="proto-picker-highlight" aria-hidden="true" ref={highlight}></span>
        {variants.map((v, i) => (
          <button
            key={v.name}
            ref={(el) => {
              items.current[i] = el
            }}
            className="proto-picker-item"
            data-active={i === current || undefined}
            aria-current={i === current ? 'true' : undefined}
            onClick={() => setActive(i)}
          >
            {v.name}
          </button>
        ))}
      </nav>
    </>
  )
}
