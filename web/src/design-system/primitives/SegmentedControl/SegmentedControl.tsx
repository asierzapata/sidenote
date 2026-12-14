import {
  SegmentedControl as BaseSegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem as BaseSegmentedControlItem,
} from '@ui-sdk/react/segmented-control'
import type { ComponentProps, ReactNode } from 'react'
import './SegmentedControl.css'

type RootProps<T extends string> = Omit<ComponentProps<typeof BaseSegmentedControl<T>>, 'className' | 'children'> & {
  size?: 'xs' | 'sm'
  className?: string
  children: ReactNode
}

type ItemProps = Omit<ComponentProps<typeof BaseSegmentedControlItem>, 'className'> & { className?: string }

const join = (base: string, extra?: string) => (extra ? `${base} ${extra}` : base)

/** A row of mutually exclusive options with a thumb that slides to the checked one. */
export function SegmentedControl<T extends string = string>({ size = 'xs', className, children, ...props }: RootProps<T>) {
  return (
    <BaseSegmentedControl<T> {...props} className={join('segmented', className)} data-size={size}>
      <SegmentedControlIndicator className="segmented-thumb" />
      {children}
    </BaseSegmentedControl>
  )
}

export function SegmentedControlItem({ className, ...props }: ItemProps) {
  return <BaseSegmentedControlItem {...props} className={join('segmented-item', className)} />
}
