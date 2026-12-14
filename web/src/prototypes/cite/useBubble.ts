import { useEffect, useState, type RefObject } from 'react'

import { useToast } from '../../components/Toast'
import { citation, useKey, useSelectionIn } from './shared'

// Selection → open bubble after the pointer lifts; cite copies it and flips to "copied".
export function useBubble(bodyRef: RefObject<HTMLDivElement | null>, bubbleClass: string) {
  const sel = useSelectionIn(bodyRef)
  const [dragging, setDragging] = useState(false)
  const [copied, setCopied] = useState<null | 'citation' | 'quote'>(null)
  const toast = useToast()

  useEffect(() => {
    const down = (e: PointerEvent) => {
      const t = e.target as HTMLElement
      if (bodyRef.current?.contains(t) && !t.closest(`.${bubbleClass}`)) setDragging(true)
    }
    const up = () => setDragging(false)
    document.addEventListener('pointerdown', down)
    document.addEventListener('pointerup', up)
    return () => {
      document.removeEventListener('pointerdown', down)
      document.removeEventListener('pointerup', up)
    }
  }, [bodyRef, bubbleClass])

  useEffect(() => setCopied(null), [sel?.text])

  function copy(kind: 'citation' | 'quote' = 'citation') {
    if (!sel) return
    const text = kind === 'citation' ? citation([sel.text]) : sel.text
    navigator.clipboard.writeText(text).then(() => {
      setCopied(kind)
      toast({ message: kind === 'citation' ? 'Copied a citation from #412' : 'Copied the quote' })
    })
  }

  useKey('c', (e) => {
    if (!sel) return
    e.preventDefault()
    copy()
  })

  return { sel, open: !!sel && !dragging, copied, copy }
}

/** The last line box of a range, so a popover can sit where the selection ends. */
export function endOf(range: Range | undefined) {
  if (!range) return undefined
  return {
    getBoundingClientRect: () => {
      const rects = range.getClientRects()
      const last = rects[rects.length - 1] ?? range.getBoundingClientRect()
      return new DOMRect(last.right, last.top, 0, last.height)
    },
  }
}
