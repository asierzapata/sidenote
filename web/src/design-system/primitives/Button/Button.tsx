import { Button as BaseButton, type ButtonState } from '@ui-sdk/react/button'
import type { ComponentProps } from 'react'
import './Button.css'

export type ButtonProps = ComponentProps<typeof BaseButton> & {
  variant?: 'secondary' | 'primary' | 'quiet'
  tone?: 'danger'
  size?: 'sm' | 'md'
  /** `label`: the uppercase label type, for quiet actions set in a row of labels. */
  voice?: 'label'
  /** Square, for a button that shows only an icon: give it an aria-label. */
  iconOnly?: boolean
}

const withBase = (extra: string | undefined) => (extra ? `button ${extra}` : 'button')

export function Button({ variant = 'secondary', tone, size = 'md', voice, iconOnly, className, ...props }: ButtonProps) {
  return (
    <BaseButton
      {...props}
      className={typeof className === 'function' ? (state: ButtonState) => withBase(className(state)) : withBase(className)}
      data-variant={variant}
      data-tone={tone}
      data-size={size}
      data-voice={voice}
      data-icon-only={iconOnly || undefined}
    />
  )
}
