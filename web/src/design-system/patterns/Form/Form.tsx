import type { ComponentProps } from 'react'
import { cx } from '../../lib/cx'
import './Form.css'

/** A form that stacks its fields, notes and actions with one rhythm. */
export function Form({ className, ...props }: ComponentProps<'form'>) {
  return <form {...props} className={cx('form', className)} />
}

/** The buttons at the foot of a form, aligned to the end. */
export function FormActions({ className, ...props }: ComponentProps<'div'>) {
  return <div {...props} className={cx('form-actions', className)} />
}
