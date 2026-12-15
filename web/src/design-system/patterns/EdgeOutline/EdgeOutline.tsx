import { Button as BaseButton } from '@ui-sdk/react/button'
import { useEffect, useRef, type ComponentProps } from 'react'
import { cx } from '../../lib/cx'
import './EdgeOutline.css'

export type EdgeOutlineItem = {
  /** What `onSelect` gets back, usually the id of the heading it jumps to. */
  id: string
  label: string
  /** After the document's own headings, such as notes or history at its end: set apart and dotted. */
  trailing?: boolean
}

export type EdgeOutlineProps = Omit<ComponentProps<'nav'>, 'onSelect'> & {
  items: EdgeOutlineItem[]
  /** The item the reader is in; its mark is longer and darker. */
  activeId?: string | null
  onSelect: (id: string) => void
}

/**
 * A document's outline as a short mark per heading on the left edge of its pane. Hovering or
 * focusing it opens the labels on a panel over the text. It sits absolutely in the nearest
 * positioned ancestor, which must not be the scroller, so it stays put while the text scrolls;
 * that pane keeps `--edge-outline-gutter` clear on its left so the marks never cover text.
 * An outline taller than the pane scrolls itself to keep the active mark in view.
 */
export function EdgeOutline({ items, activeId, onSelect, className, ...props }: EdgeOutlineProps) {
  const navRef = useRef<HTMLElement>(null)

  // Scrolls only the outline: scrollIntoView would also scroll the reading pane under it.
  useEffect(() => {
    const nav = navRef.current
    const mark = nav?.querySelector<HTMLElement>('[data-active]')
    if (!nav || !mark || nav.scrollHeight <= nav.clientHeight) return
    const top = mark.offsetTop - nav.scrollTop
    if (top < 0 || top + mark.offsetHeight > nav.clientHeight) {
      nav.scrollTop = mark.offsetTop - (nav.clientHeight - mark.offsetHeight) / 2
    }
  }, [activeId])

  return (
    <nav {...props} ref={navRef} className={cx('edge-outline', className)}>
      {items.map((item) => (
        <BaseButton
          key={item.id}
          className="edge-outline-item"
          data-active={item.id === activeId || undefined}
          data-trailing={item.trailing || undefined}
          aria-current={item.id === activeId ? 'location' : undefined}
          onClick={() => onSelect(item.id)}
        >
          <span className="edge-outline-mark" aria-hidden="true" />
          <span className="edge-outline-label" dir="auto">
            {item.label}
          </span>
        </BaseButton>
      ))}
    </nav>
  )
}
