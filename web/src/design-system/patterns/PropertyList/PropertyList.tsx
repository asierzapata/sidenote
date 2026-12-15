import type { ComponentProps, ReactNode } from 'react'
import { cx } from '../../lib/cx'
import './PropertyList.css'

/** Facts about one thing, a label on the left and its value on the right. */
export function PropertyList({ className, ...props }: ComponentProps<'dl'>) {
  return <dl {...props} className={cx('property-list', className)} />
}

type PropertyProps = Omit<ComponentProps<'div'>, 'className'> & {
  className?: string
  label: ReactNode
  /** `needs` draws the value as something waiting on the owner, like a missed run. */
  tone?: 'neutral' | 'needs'
}

/** One row of a PropertyList. Long values are cut off with an ellipsis. */
export function Property({ className, label, tone = 'neutral', children, ...props }: PropertyProps) {
  return (
    <div {...props} className={cx('property', className)}>
      <dt>{label}</dt>
      <dd data-tone={tone}>{children}</dd>
    </div>
  )
}
