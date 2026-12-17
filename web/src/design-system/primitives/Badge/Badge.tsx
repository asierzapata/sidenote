import type { ComponentProps } from 'react'
import { cx } from '../../lib/cx'
import './Badge.css'

type Props = Omit<ComponentProps<'span'>, 'className'> & {
  className?: string
  /** `danger` turns the text red with a dot. The other tones look like `neutral` and are kept so existing callers compile; leave them out in new code. */
  tone?: 'neutral' | 'needs' | 'danger' | 'positive' | 'accent'
  /** `sm` is a count beside a tab or a label. */
  size?: 'sm' | 'md'
}

/** A short status or count in a pill. */
export function Badge({ className, tone = 'neutral', size = 'md', ...props }: Props) {
  return <span {...props} data-tone={tone} data-size={size} className={cx('badge', className)} />
}
