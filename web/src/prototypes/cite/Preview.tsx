import { Button } from '@ui-sdk/react/button'
import { Popover, PopoverContent, PopoverTitle } from '@ui-sdk/react/popover'
import { useRef } from 'react'

import { Check } from '../../components/Icons'
import { ENTRY, Reader } from './shared'
import { useBubble } from './useBubble'

// Axis: show what you'll send. A small card previews the citation an agent will get, with a quote-only escape hatch.
export function Preview() {
  const bodyRef = useRef<HTMLDivElement>(null)
  const { sel, open, copied, copy } = useBubble(bodyRef, 'pi-card')
  const words = sel?.text.split(/\s+/).length ?? 0

  return (
    <Reader
      bodyRef={bodyRef}
      overlay={
        <Popover open={open} onOpenChange={() => {}}>
          <PopoverContent
            anchor={sel?.range}
            side="bottom"
            sideOffset={10}
            initialFocus="none"
            finalFocus="none"
            className="pi-card"
          >
            <PopoverTitle className="pi-card-eyebrow">
              <span>Citation</span>
              <span>{words} {words === 1 ? 'word' : 'words'}</span>
            </PopoverTitle>
            <blockquote className="pi-card-quote">“{sel?.text.replace(/^["“]|["”]$/g, '')}”</blockquote>
            <div className="pi-card-source">
              <span className="pi-card-id">#{ENTRY.id}</span>
              <span className="pi-card-title">{ENTRY.title}</span>
            </div>
            <div className="pi-card-foot">
              <Button className="pi-card-secondary" onMouseDown={(e) => e.preventDefault()} onClick={() => copy('quote')}>
                {copied === 'quote' ? 'Quote copied' : 'Quote only'}
              </Button>
              <Button
                className="pill pill-small pill-primary pi-card-primary"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => copy()}
              >
                {copied === 'citation' ? (
                  <>
                    <Check size={12} /> Copied
                  </>
                ) : (
                  <>
                    Copy citation <kbd className="pi-card-kbd">C</kbd>
                  </>
                )}
              </Button>
            </div>
          </PopoverContent>
        </Popover>
      }
    />
  )
}
