import {
  Field as BaseField,
  FieldDescription as BaseFieldDescription,
  FieldError as BaseFieldError,
  FieldLabel as BaseFieldLabel,
} from '@ui-sdk/react/field'
import { useId, type ComponentProps, type ReactNode } from 'react'
import { cx } from '../../lib/cx'
import './Field.css'

type WithClass<T> = Omit<T, 'className'> & { className?: string }

/** A label, a control and its description or error, stacked. Wraps one Input, Textarea or Select. */
export function Field({ className, ...props }: WithClass<ComponentProps<typeof BaseField>>) {
  return <BaseField {...props} className={cx('field', className)} />
}

/** Names the field's control. Give it className="visually-hidden" when the context names it already. */
export function FieldLabel({ className, ...props }: WithClass<ComponentProps<typeof BaseFieldLabel>>) {
  return <BaseFieldLabel {...props} className={cx('field-label', className)} />
}

export function FieldDescription({ className, ...props }: WithClass<ComponentProps<typeof BaseFieldDescription>>) {
  return <BaseFieldDescription {...props} className={cx('field-description', className)} />
}

/** Shown when the field is invalid; `match` shows it whenever the Field's `invalid` is set. */
export function FieldError({ className, ...props }: WithClass<ComponentProps<typeof BaseFieldError>>) {
  return <BaseFieldError {...props} className={cx('field-error', className)} />
}

type GroupProps = Omit<ComponentProps<'div'>, 'children'> & { label: ReactNode; children: ReactNode }

/** A Field for a control that isn't a text box, like a SegmentedControl or a row of
 *  swatches: the label names the group instead of one input. */
export function FieldGroup({ label, className, children, ...props }: GroupProps) {
  const id = useId()
  return (
    <div {...props} role="group" aria-labelledby={id} className={cx('field', className)}>
      <span id={id} className="field-label">
        {label}
      </span>
      {children}
    </div>
  )
}
