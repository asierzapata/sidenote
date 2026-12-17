import type { ComponentProps } from 'react'
import { cx } from '../../lib/cx'
import './Kbd.css'

type Props = Omit<ComponentProps<'kbd'>, 'className'> & {
  className?: string
  /** `sm` sits inline in hints and menus; `md` names a key in a list of shortcuts. */
  size?: 'sm' | 'md'
  /** `primary` marks the key of the thing that is selected. */
  tone?: 'primary'
}

/** A key on the keyboard, as a shortcut hint shows it. */
export function Kbd({ className, size = 'sm', tone, ...props }: Props) {
  return <kbd {...props} data-size={size} data-tone={tone} className={cx('kbd', className)} />
}
