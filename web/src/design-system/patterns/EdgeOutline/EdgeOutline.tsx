import { Button as BaseButton } from '@ui-sdk/react/button'
import type { ComponentProps } from 'react'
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
 */
export function EdgeOutline({ items, activeId, onSelect, className, ...props }: EdgeOutlineProps) {
  return (
    <nav {...props} className={cx('edge-outline', className)}>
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
