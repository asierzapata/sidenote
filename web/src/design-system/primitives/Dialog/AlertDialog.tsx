import {
  AlertDialogBackdrop as BaseAlertDialogBackdrop,
  AlertDialogContent as BaseAlertDialogContent,
  AlertDialogDescription as BaseAlertDialogDescription,
  AlertDialogTitle as BaseAlertDialogTitle,
} from '@ui-sdk/react/alert-dialog'
import type { ComponentProps } from 'react'
import { cx } from '../../lib/cx'
import './Overlay.css'
import './Dialog.css'

// The parts this file doesn't wrap pass through, so pages import every part from here.
export * from '@ui-sdk/react/alert-dialog'
export { DialogActions as AlertDialogActions } from './Dialog'

type WithClass<T> = Omit<T, 'className'> & { className?: string }

export function AlertDialogBackdrop({ className, ...props }: WithClass<ComponentProps<typeof BaseAlertDialogBackdrop>>) {
  return <BaseAlertDialogBackdrop {...props} className={cx('backdrop', className)} />
}

/** A dialog that asks to confirm something; it has no ✕, only its actions close it. */
export function AlertDialogContent({ className, ...props }: WithClass<ComponentProps<typeof BaseAlertDialogContent>>) {
  return <BaseAlertDialogContent {...props} className={cx('dialog', className)} />
}

export function AlertDialogTitle({ className, ...props }: WithClass<ComponentProps<typeof BaseAlertDialogTitle>>) {
  return <BaseAlertDialogTitle {...props} className={cx('dialog-title', className)} />
}

export function AlertDialogDescription({ className, ...props }: WithClass<ComponentProps<typeof BaseAlertDialogDescription>>) {
  return <BaseAlertDialogDescription {...props} className={cx('dialog-description', className)} />
}
