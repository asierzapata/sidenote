import { Button } from '@ui-sdk/react/button'
import { Popover, PopoverContent, PopoverTitle } from '@ui-sdk/react/popover'
import { useEffect, useRef, useState } from 'react'

import { Check } from '../../components/Icons'
import { useToast } from '../../components/Toast'
import { citation, useKey, useSelectionIn } from './shared'
import { Reader } from './shared'

// Axis: at the selection. A small pill appears over the passage you selected.
export function Bubble() {
  const bodyRef = useRef<HTMLDivElement>(null)
  const sel = useSelectionIn(bodyRef)
  const [dragging, setDragging] = useState(false)
  const [copied, setCopied] = useState(false)
  const toast = useToast()

  useEffect(() => {
    const down = (e: PointerEvent) => {
      const t = e.target as HTMLElement
      if (bodyRef.current?.contains(t) && !t.closest('.pc-bubble')) setDragging(true)
    }
    const up = () => setDragging(false)
    document.addEventListener('pointerdown', down)
    document.addEventListener('pointerup', up)
    return () => {
      document.removeEventListener('pointerdown', down)
      document.removeEventListener('pointerup', up)
    }
  }, [])

  useEffect(() => setCopied(false), [sel?.text])

  function cite() {
    if (!sel) return
    navigator.clipboard.writeText(citation([sel.text])).then(() => {
      setCopied(true)
      toast({ message: 'Copied a citation from #412' })
    })
  }

  useKey('c', (e) => {
    if (!sel) return
    e.preventDefault()
    cite()
  })

  const open = !!sel && !dragging

  return (
    <Reader
      bodyRef={bodyRef}
      overlay={
        <Popover open={open} onOpenChange={() => {}}>
          <PopoverContent
            anchor={sel?.range}
            side="top"
            sideOffset={8}
            initialFocus="none"
            finalFocus="none"
            className="pc-bubble"
          >
            <PopoverTitle className="visually-hidden">Selection</PopoverTitle>
            <Button
              className="pc-bubble-btn"
              data-copied={copied || undefined}
              onMouseDown={(e) => e.preventDefault()}
              onClick={cite}
            >
              <span className="pc-bubble-label" key={copied ? 'done' : 'cite'}>
                {copied ? (
                  <>
                    <Check size={12} /> Copied
                  </>
                ) : (
                  <>
                    <span className="pc-quote-glyph" aria-hidden="true">“</span> Cite for an agent
                  </>
                )}
              </span>
              {!copied && <kbd className="pc-kbd">C</kbd>}
            </Button>
          </PopoverContent>
        </Popover>
      }
    />
  )
}
