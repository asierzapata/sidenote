import { Button as BaseButton, type ButtonState } from '@ui-sdk/react/button'
import type { ComponentProps } from 'react'
import './Button.css'

export type ButtonProps = ComponentProps<typeof BaseButton> & {
  variant?: 'secondary' | 'primary' | 'quiet'
  /** `danger` for destruction; `muted` for a quiet control in the tertiary ink, like attach or clear. */
  tone?: 'danger' | 'muted'
  size?: 'sm' | 'md'
  /** `label`: the uppercase label type, for quiet actions set in a row of labels. */
  voice?: 'label'
  /** Square, for a button that shows only an icon: give it an aria-label. */
  iconOnly?: boolean
  /** On phones, grows to the touch height (`--control-lg`): for actions a thumb taps in a row. */
  touch?: boolean
}

const withBase = (extra: string | undefined) => (extra ? `button ${extra}` : 'button')

export function Button({ variant = 'secondary', tone, size = 'md', voice, iconOnly, touch, className, ...props }: ButtonProps) {
  return (
    <BaseButton
      {...props}
      className={typeof className === 'function' ? (state: ButtonState) => withBase(className(state)) : withBase(className)}
      data-variant={variant}
      data-tone={tone}
      data-size={size}
      data-voice={voice}
      data-icon-only={iconOnly || undefined}
      data-touch={touch || undefined}
    />
  )
}
