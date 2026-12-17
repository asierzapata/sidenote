import { Input as BaseInput } from '@ui-sdk/react/input'
import { Textarea as BaseTextarea } from '@ui-sdk/react/textarea'
import type { ComponentProps, CSSProperties } from 'react'
import { cx } from '../../lib/cx'
import './Input.css'

type WithClass<T> = Omit<T, 'className'> & { className?: string }

type InputProps = Omit<WithClass<ComponentProps<typeof BaseInput>>, 'size'> & {
  /** `md` for forms in panels; `lg` for a screen built around one field, like sign-in. */
  size?: 'md' | 'lg'
  /** `pill` rounds a single-line, search-like input fully. */
  shape?: 'pill'
}

/** A one-line text box. Put it in a Field, or give it an aria-label. */
export function Input({ size = 'md', shape, className, ...props }: InputProps) {
  return <BaseInput {...props} className={cx('input', className)} data-size={size} data-shape={shape} />
}

/** A text box that grows with its text, never shorter than `rows`. Put it in a Field, or give it an aria-label. */
export function Textarea({ size = 'md', className, style, ...props }: WithClass<ComponentProps<typeof BaseTextarea>> & {
  /** `lg` for the field that names the thing, like a title. */
  size?: 'md' | 'lg'
}) {
  // autoResize only honours a CSS min-height, so `rows` becomes one.
  const rows = props.rows ? ({ '--textarea-rows': props.rows } as CSSProperties) : undefined
  return (
    <BaseTextarea
      {...props}
      style={rows ? { ...rows, ...style } : style}
      className={cx('input', className)}
      data-size={size}
      data-multiline=""
    />
  )
}
