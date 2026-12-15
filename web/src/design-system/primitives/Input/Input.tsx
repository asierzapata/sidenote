import { Input as BaseInput } from '@ui-sdk/react/input'
import { Textarea as BaseTextarea } from '@ui-sdk/react/textarea'
import type { ComponentProps } from 'react'
import { cx } from '../../lib/cx'
import './Input.css'

type WithClass<T> = Omit<T, 'className'> & { className?: string }

type InputProps = Omit<WithClass<ComponentProps<typeof BaseInput>>, 'size'> & {
  /** `md` for forms in panels; `lg` for a screen built around one field, like sign-in. */
  size?: 'md' | 'lg'
}

/** A one-line text box. Put it in a Field, or give it an aria-label. */
export function Input({ size = 'md', className, ...props }: InputProps) {
  return <BaseInput {...props} className={cx('input', className)} data-size={size} />
}

/** A text box that grows with its text. Put it in a Field, or give it an aria-label. */
export function Textarea({ className, ...props }: WithClass<ComponentProps<typeof BaseTextarea>>) {
  return <BaseTextarea {...props} className={cx('input', className)} data-multiline="" />
}
