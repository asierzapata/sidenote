import { Separator as BaseSeparator } from '@ui-sdk/react/separator'
import type { ComponentProps } from 'react'
import { cx } from '../../lib/cx'
import './Separator.css'

type Props = Omit<ComponentProps<typeof BaseSeparator>, 'className'> & { className?: string }

/** A hairline between two groups of content. */
export function Separator({ className, ...props }: Props) {
  return <BaseSeparator {...props} className={cx('separator', className)} />
}
