import { Button } from '@ui-sdk/react/button'
import { Popover, PopoverContent, PopoverTitle } from '@ui-sdk/react/popover'
import { useRef } from 'react'

import { Check } from '../../components/Icons'
import { Reader } from './shared'
import { useBubble } from './useBubble'

// Axis: bold. An inverted ink capsule, like the system edit menu: one verb, impossible to miss.
export function Ink() {
  const bodyRef = useRef<HTMLDivElement>(null)
  const { sel, open, copied, copy } = useBubble(bodyRef, 'pi-ink')

  return (
    <Reader
      bodyRef={bodyRef}
      overlay={
        <Popover open={open} onOpenChange={() => {}}>
          <PopoverContent anchor={sel?.range} side="top" sideOffset={10} initialFocus="none" finalFocus="none" className="pi-ink">
            <PopoverTitle className="visually-hidden">Cite the selection</PopoverTitle>
            <Button className="pi-ink-btn" onMouseDown={(e) => e.preventDefault()} onClick={() => copy()}>
              <span className="pi-ink-label" key={copied ? 'done' : 'cite'}>
                {copied ? <Check size={13} /> : <span className="pi-ink-glyph" aria-hidden="true">“</span>}
                {copied ? 'Copied' : 'Cite'}
              </span>
            </Button>
            <span className="pi-ink-sep" aria-hidden="true" />
            <kbd className="pi-ink-kbd">C</kbd>
          </PopoverContent>
        </Popover>
      }
    />
  )
}
