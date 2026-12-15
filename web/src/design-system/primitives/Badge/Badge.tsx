import type { ComponentProps } from 'react'
import { cx } from '../../lib/cx'
import './Badge.css'

type Props = Omit<ComponentProps<'span'>, 'className'> & {
  className?: string
  /** `needs` and `danger` ask for attention; `positive` marks something done; `accent` marks something new. */
  tone?: 'neutral' | 'needs' | 'danger' | 'positive' | 'accent'
  /** `sm` is a count beside a tab or a label. */
  size?: 'sm' | 'md'
}

/** A short status or count in a pill. */
export function Badge({ className, tone = 'neutral', size = 'md', ...props }: Props) {
  return <span {...props} data-tone={tone} data-size={size} className={cx('badge', className)} />
}
