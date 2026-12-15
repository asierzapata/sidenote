import type { ComponentProps } from 'react'
import { cx } from '../../lib/cx'
import './Kbd.css'

type Props = Omit<ComponentProps<'kbd'>, 'className'> & {
  className?: string
  /** `sm` sits inline in hints and menus; `md` names a key in a list of shortcuts. */
  size?: 'sm' | 'md'
}

/** A key on the keyboard, as a shortcut hint shows it. */
export function Kbd({ className, size = 'sm', ...props }: Props) {
  return <kbd {...props} data-size={size} className={cx('kbd', className)} />
}
