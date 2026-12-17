import { Button } from '../design-system/primitives/Button/Button'
import { Kbd } from '../design-system/primitives/Kbd/Kbd'
import { Popover, PopoverContent, PopoverTitle } from '../design-system/primitives/Popover/Popover'
import { useEffect, useState, type RefObject } from 'react'

import { citation } from '../lib/reference'
import { Check } from '../design-system/icons/Icons'
import { useToast } from './Toast'

type Referable = { id: number; title: string }
type Selected = { range: Range; text: string }

/** The passage selected inside `container`, while one is, and copying it as a citation. */
export function useCitation(container: RefObject<HTMLElement | null>, entry: Referable, enabled: boolean) {
  const [sel, setSel] = useState<Selected | null>(null)
  const [dragging, setDragging] = useState(false)
  const [copied, setCopied] = useState(false)
  const toast = useToast()

  useEffect(() => {
    if (!enabled) {
      setSel(null)
      return
    }
    function onChange() {
      const s = window.getSelection()
      const el = container.current
      if (!s || s.isCollapsed || s.rangeCount === 0 || !el) return setSel(null)
      const range = s.getRangeAt(0)
      const text = s.toString().trim()
      setSel(text && el.contains(range.commonAncestorContainer) ? { range: range.cloneRange(), text } : null)
    }
    // The bubble waits for the pointer to lift, so it doesn't chase the selection while you drag.
    const down = (e: PointerEvent) => {
      const t = e.target as HTMLElement
      if (container.current?.contains(t) && !t.closest('.cite-bubble')) setDragging(true)
    }
    const up = () => setDragging(false)
    document.addEventListener('selectionchange', onChange)
    document.addEventListener('pointerdown', down)
    document.addEventListener('pointerup', up)
    document.addEventListener('pointercancel', up)
    return () => {
      document.removeEventListener('selectionchange', onChange)
      document.removeEventListener('pointerdown', down)
      document.removeEventListener('pointerup', up)
      document.removeEventListener('pointercancel', up)
    }
  }, [container, enabled])

  useEffect(() => setCopied(false), [sel?.text])

  function copy() {
    if (!sel) return
    navigator.clipboard.writeText(citation(entry, sel.text)).then(
      () => {
        setCopied(true)
        toast({ message: `Copied a citation from #${entry.id}` })
      },
      () => toast({ message: 'Couldn’t copy the citation' }),
    )
  }

  return { selected: sel, open: !!sel && !dragging, copied, copy }
}

type Citation = Pick<ReturnType<typeof useCitation>, 'selected' | 'open' | 'copied' | 'copy'>

/** The actions on a selected passage: quote it into a margin note (with `onQuote`) and cite it for an agent. One bubble, so they never stack on top of each other. */
export function CiteBubble({ citation: c, onQuote }: { citation: Citation; onQuote?: (text: string) => void }) {
  // On touch the system's own selection menu sits above the text, so ours goes below it.
  const coarse = window.matchMedia('(pointer: coarse)').matches
  return (
    <Popover open={c.open} onOpenChange={() => {}}>
      <PopoverContent
        anchor={c.selected?.range}
        side={coarse ? 'bottom' : 'top'}
        sideOffset={8}
        initialFocus="none"
        finalFocus="none"
        className="cite-bubble"
      >
        <PopoverTitle className="visually-hidden">Quote or cite the selection</PopoverTitle>
        {onQuote && (
          <Button
            variant="quiet"
            size="sm"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => c.selected && onQuote(c.selected.text)}
          >
            Quote
            <Kbd aria-hidden="true">N</Kbd>
          </Button>
        )}
        <Button variant="quiet" size="sm" onMouseDown={(e) => e.preventDefault()} onClick={c.copy}>
          <span className="cite-bubble-label" key={c.copied ? 'done' : 'cite'}>
            {c.copied && <Check size={11} />}
            {c.copied ? 'Cited' : 'Cite for agent'}
          </span>
          {!c.copied && <Kbd aria-hidden="true">C</Kbd>}
        </Button>
      </PopoverContent>
    </Popover>
  )
}
