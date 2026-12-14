import { Button } from '@ui-sdk/react/button'
import { Popover, PopoverContent, PopoverTitle } from '@ui-sdk/react/popover'
import { useRef } from 'react'

import { Check } from '../../components/Icons'
import { Reader } from './shared'
import { useBubble } from './useBubble'

// Axis: bold. An inverted ink plate on the house 6px radius. `mono` swaps the sans verb for the Ledger mono label.
export function Ink({ mono = false }: { mono?: boolean }) {
  const bodyRef = useRef<HTMLDivElement>(null)
  const { sel, open, copied, copy } = useBubble(bodyRef, 'pi-ink')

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
            className="pi-ink"
            data-mono={mono || undefined}
          >
            <PopoverTitle className="visually-hidden">Cite the selection</PopoverTitle>
            <Button className="pi-ink-btn" onMouseDown={(e) => e.preventDefault()} onClick={() => copy()}>
              <span className="pi-ink-label" key={copied ? 'done' : 'cite'}>
                {copied ? (
                  <Check size={mono ? 11 : 13} />
                ) : (
                  !mono && <span className="pi-ink-glyph" aria-hidden="true">“</span>
                )}
                {mono ? (copied ? 'Cited' : 'Cite for agent') : copied ? 'Copied' : 'Cite'}
              </span>
            </Button>
            {!copied && (
              <>
                <span className="pi-ink-sep" aria-hidden="true" />
                <kbd className="pi-ink-kbd">C</kbd>
              </>
            )}
          </PopoverContent>
        </Popover>
      }
    />
  )
}
