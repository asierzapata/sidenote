import { Switch as BaseSwitch, SwitchThumb } from '@ui-sdk/react/switch'
import type { ComponentProps } from 'react'
import { cx } from '../../lib/cx'
import './Switch.css'

type Props = Omit<ComponentProps<typeof BaseSwitch>, 'className' | 'children'> & { className?: string }

/** Turns one setting on or off, and takes effect at once. Name it with a FieldLabel or aria-label. */
export function Switch({ className, ...props }: Props) {
  return (
    <BaseSwitch {...props} className={cx('switch', className)}>
      <SwitchThumb className="switch-thumb" />
    </BaseSwitch>
  )
}
