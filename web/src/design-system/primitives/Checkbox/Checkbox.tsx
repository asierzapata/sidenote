import { Checkbox as BaseCheckbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import type { ComponentProps } from 'react'
import { Check } from '../../icons/Icons'
import { cx } from '../../lib/cx'
import './Checkbox.css'

type Props = Omit<ComponentProps<typeof BaseCheckbox>, 'className' | 'children'> & { className?: string }

/** A round box that ticks something off, like a task. Name it with aria-label. */
export function Checkbox({ className, ...props }: Props) {
  return (
    <BaseCheckbox {...props} className={cx('checkbox', className)}>
      <CheckboxIndicator className="checkbox-indicator">
        <Check size={10} />
      </CheckboxIndicator>
    </BaseCheckbox>
  )
}
