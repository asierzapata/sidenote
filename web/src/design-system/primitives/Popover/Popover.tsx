import { PopoverContent as BasePopoverContent } from '@ui-sdk/react/popover'
import type { ComponentProps } from 'react'
import { cx } from '../../lib/cx'
import '../Popup/Popup.css'
import './Popover.css'

// The parts this file doesn't wrap pass through, so pages import every part from here.
export * from '@ui-sdk/react/popover'

type ContentProps = Omit<ComponentProps<typeof BasePopoverContent>, 'className'> & {
  className?: string
  /** Drops the shared popup surface, for a panel with a look of its own, like an ink plate. */
  unstyled?: boolean
}

/** A panel anchored to its trigger, on the shared popup surface. Size it with a page class. */
export function PopoverContent({ className, unstyled, side = 'bottom', sideOffset = 6, ...props }: ContentProps) {
  return (
    <BasePopoverContent
      {...props}
      side={side}
      sideOffset={sideOffset}
      className={unstyled ? className : cx('popup popover', className)}
    />
  )
}
