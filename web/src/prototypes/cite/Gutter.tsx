import { Button } from '@ui-sdk/react/button'
import { useEffect, useRef, useState } from 'react'

import { Check } from '../../components/Icons'
import { useToast } from '../../components/Toast'
import { citation, inside, Reader, useKey, useSelectionIn } from './shared'

const BLOCKS = 'p, li, h2, h3, h4, blockquote, pre'

// Axis: by paragraph, from the margin. A mark beside each block cites it whole; Shift extends.
export function Gutter() {
  const bodyRef = useRef<HTMLDivElement>(null)
  const sel = useSelectionIn(bodyRef)
  const [hover, setHover] = useState<HTMLElement | null>(null)
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const [cited, setCited] = useState<HTMLElement[]>([])
  const [done, setDone] = useState(false)
  const toast = useToast()

  const blocks = () => [...(bodyRef.current?.querySelectorAll<HTMLElement>(BLOCKS) ?? [])]

  useEffect(() => {
    const body = bodyRef.current
    if (!body) return
    const over = (e: PointerEvent) => {
      const block = (e.target as HTMLElement).closest<HTMLElement>(BLOCKS)
      if (block && body.contains(block)) setHover(block)
    }
    const leave = () => setHover(null)
    body.addEventListener('pointerover', over)
    body.addEventListener('pointerleave', leave)
    return () => {
      body.removeEventListener('pointerover', over)
      body.removeEventListener('pointerleave', leave)
    }
  }, [])

  useEffect(() => {
    for (const b of blocks()) b.toggleAttribute('data-cited', cited.includes(b))
  }, [cited])

  useEffect(() => setDone(false), [hover])

  function copy(quotes: string[], what: string) {
    navigator.clipboard.writeText(citation(quotes)).then(() => {
      setDone(true)
      toast({ message: `Cited ${what} from #412` })
    })
  }

  function cite(block: HTMLElement, extend: boolean) {
    if (sel && inside(sel.range, block)) {
      setCited([block])
      return copy([sel.text], 'the selection')
    }
    const all = blocks()
    let range = [block]
    if (extend && anchor) {
      const i = all.indexOf(anchor)
      const j = all.indexOf(block)
      range = all.slice(Math.min(i, j), Math.max(i, j) + 1)
    } else {
      setAnchor(block)
    }
    setCited(range)
    copy(
      range.map((el) => el.innerText),
      range.length === 1 ? 'a paragraph' : `${range.length} paragraphs`,
    )
  }

  useKey('c', (e) => {
    if (!sel) return
    e.preventDefault()
    copy([sel.text], 'the selection')
  })

  const top = hover && bodyRef.current ? hover.getBoundingClientRect().top - bodyRef.current.getBoundingClientRect().top : 0

  return (
    <Reader
      bodyRef={bodyRef}
      overlay={
        hover && (
          <Button
            className="pc-gutter-mark"
            style={{ transform: `translateY(${top}px)` }}
            data-done={done || undefined}
            aria-label={sel && inside(sel.range, hover) ? 'Cite the selection for an agent' : 'Cite this paragraph for an agent. Shift extends from the last one.'}
            title="Cite for an agent · Shift-click to extend"
            onClick={(e) => cite(hover, e.shiftKey)}
          >
            {done ? <Check size={12} /> : <span aria-hidden="true">“</span>}
          </Button>
        )
      }
    />
  )
}
