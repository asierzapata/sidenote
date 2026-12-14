import { Button } from '@ui-sdk/react/button'
import { Popover, PopoverContent, PopoverTitle } from '@ui-sdk/react/popover'
import { useRef } from 'react'

import { Reader } from './shared'
import { endOf, useBubble } from './useBubble'

// Axis: stationery. A flat, square ledger tab pinned where the selection ends; hairlines and a mono label, no shadow.
export function Tab() {
  const bodyRef = useRef<HTMLDivElement>(null)
  const { sel, open, copied, copy } = useBubble(bodyRef, 'pi-tab')

  return (
    <Reader
      bodyRef={bodyRef}
      overlay={
        <Popover open={open} onOpenChange={() => {}}>
          <PopoverContent
            anchor={endOf(sel?.range)}
            side="bottom"
            align="start"
            sideOffset={6}
            initialFocus="none"
            finalFocus="none"
            className="pi-tab"
          >
            <PopoverTitle className="visually-hidden">Cite the selection</PopoverTitle>
            <Button
              className="pi-tab-btn"
              data-copied={copied || undefined}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => copy()}
            >
              <span className="pi-tab-label">{copied ? 'Cited · on clipboard' : 'Cite for agent'}</span>
              <span className="pi-tab-key">C</span>
            </Button>
          </PopoverContent>
        </Popover>
      }
    />
  )
}
