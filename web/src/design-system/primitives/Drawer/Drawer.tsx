import {
  DrawerBackdrop as BaseDrawerBackdrop,
  DrawerClose,
  DrawerContent as BaseDrawerContent,
  DrawerTitle as BaseDrawerTitle,
} from '@ui-sdk/react/drawer'
import type { ComponentProps } from 'react'
import { Close } from '../../icons/Icons'
import { cx } from '../../lib/cx'
import { Button } from '../Button/Button'
import '../Dialog/Overlay.css'
import './Drawer.css'

// The parts this file doesn't wrap pass through, so pages import every part from here.
export * from '@ui-sdk/react/drawer'

type WithClass<T> = Omit<T, 'className'> & { className?: string }

export function DrawerBackdrop({ className, ...props }: WithClass<ComponentProps<typeof BaseDrawerBackdrop>>) {
  return <BaseDrawerBackdrop {...props} className={cx('backdrop', className)} />
}

/** A panel that slides in from an edge: a sheet with a grab handle from the bottom, a
 *  full-height panel from the side. Fill it with DrawerHeader and DrawerBody. */
export function DrawerContent({ className, ...props }: WithClass<ComponentProps<typeof BaseDrawerContent>>) {
  return <BaseDrawerContent {...props} className={cx('drawer', className)} />
}

/** The title row: DrawerTitle and DrawerCloseButton. */
export function DrawerHeader({ className, ...props }: ComponentProps<'header'>) {
  return <header {...props} className={cx('drawer-header', className)} />
}

export function DrawerTitle({ className, ...props }: WithClass<ComponentProps<typeof BaseDrawerTitle>>) {
  return <BaseDrawerTitle {...props} className={cx('drawer-title', className)} />
}

/** The part that scrolls. */
export function DrawerBody({ className, ...props }: ComponentProps<'div'>) {
  return <div {...props} className={cx('drawer-body', className)} />
}

export function DrawerCloseButton({ className, 'aria-label': label = 'Close' }: { className?: string; 'aria-label'?: string }) {
  return (
    <DrawerClose className={className} render={<Button variant="secondary" iconOnly />} aria-label={label}>
      <Close size={15} />
    </DrawerClose>
  )
}
