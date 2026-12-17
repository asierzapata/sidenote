import {
  DialogBackdrop as BaseDialogBackdrop,
  DialogClose,
  DialogContent as BaseDialogContent,
  DialogDescription as BaseDialogDescription,
  DialogTitle as BaseDialogTitle,
} from '@ui-sdk/react/dialog'
import type { ComponentProps } from 'react'
import { Close } from '../../icons/Icons'
import { cx } from '../../lib/cx'
import { Button } from '../Button/Button'
import './Overlay.css'
import './Dialog.css'

// The parts this file doesn't wrap pass through, so pages import every part from here.
export * from '@ui-sdk/react/dialog'

type WithClass<T> = Omit<T, 'className'> & { className?: string }

export function DialogBackdrop({ className, ...props }: WithClass<ComponentProps<typeof BaseDialogBackdrop>>) {
  return <BaseDialogBackdrop {...props} className={cx('backdrop', className)} />
}

/** A centred panel over the page. Size or lay it out with a page class. `unstyled` drops the
 *  panel for a surface of its own, such as a command palette or an image lightbox. */
export function DialogContent({ className, unstyled, ...props }: WithClass<ComponentProps<typeof BaseDialogContent>> & { unstyled?: boolean }) {
  return <BaseDialogContent {...props} className={unstyled ? className : cx('dialog', className)} />
}

export function DialogTitle({ className, ...props }: WithClass<ComponentProps<typeof BaseDialogTitle>>) {
  return <BaseDialogTitle {...props} className={cx('dialog-title', className)} />
}

export function DialogDescription({ className, ...props }: WithClass<ComponentProps<typeof BaseDialogDescription>>) {
  return <BaseDialogDescription {...props} className={cx('dialog-description', className)} />
}

/** The row of buttons at the foot of a dialog, aligned to the end. */
export function DialogActions({ className, ...props }: ComponentProps<'div'>) {
  return <div {...props} className={cx('dialog-actions', className)} />
}

/** The ✕ in a dialog's corner. */
export function DialogCloseButton({ className, 'aria-label': label = 'Close', size = 'sm' }: { className?: string; 'aria-label'?: string; size?: 'sm' | 'md' }) {
  return (
    <DialogClose className={cx('dialog-close', className)} render={<Button variant="secondary" size={size} iconOnly />} aria-label={label}>
      <Close size={size === 'sm' ? 13 : 15} />
    </DialogClose>
  )
}
