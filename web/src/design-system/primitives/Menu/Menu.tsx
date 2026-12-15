import { MenuContent as BaseMenuContent, MenuItem as BaseMenuItem } from '@ui-sdk/react/menu'
import type { ComponentProps } from 'react'
import { cx } from '../../lib/cx'
import '../Popup/Popup.css'
import './Menu.css'

// The parts this file doesn't wrap pass through, so pages import every part from here.
export * from '@ui-sdk/react/menu'

type WithClass<T> = Omit<T, 'className'> & { className?: string }

/** A list of actions, on the shared popup surface; a bottom sheet on phones with presentation="auto". */
export function MenuContent({ className, side = 'bottom', align = 'start', sideOffset = 6, ...props }: WithClass<ComponentProps<typeof BaseMenuContent>>) {
  return <BaseMenuContent {...props} side={side} align={align} sideOffset={sideOffset} className={cx('popup menu-list', className)} />
}

/** One action. `destructive` draws it in the danger colour. */
export function MenuItem({ className, ...props }: WithClass<ComponentProps<typeof BaseMenuItem>>) {
  return <BaseMenuItem {...props} className={cx('popup-item menu-action', className)} />
}
