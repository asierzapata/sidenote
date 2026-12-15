import {
  Select as BaseSelect,
  SelectContent as BaseSelectContent,
  SelectItem as BaseSelectItem,
  SelectItemIndicator,
  SelectTrigger as BaseSelectTrigger,
  SelectValue,
} from '@ui-sdk/react/select'
import type { ComponentProps, ReactNode } from 'react'
import { Check } from '../../icons/Icons'
import { cx } from '../../lib/cx'
import '../Popup/Popup.css'
import './Select.css'

type WithClass<T> = Omit<T, 'className'> & { className?: string }

/** Picks one value from a list. Opens as a popup, and as a bottom sheet on phones. */
export function Select<T extends string = string>(props: ComponentProps<typeof BaseSelect<T>>) {
  return <BaseSelect<T> presentation="auto" {...props} />
}

type TriggerProps = WithClass<ComponentProps<typeof BaseSelectTrigger>> & {
  /** `md` fills a form field; `sm` sits in a toolbar of filters and sizes to its value. */
  size?: 'sm' | 'md'
  /** A filter that narrows what's shown: drawn in the accent colour. */
  active?: boolean
}

/** Shows the chosen value. Without children it renders the value itself. */
export function SelectTrigger({ size = 'md', active, className, children, ...props }: TriggerProps) {
  return (
    <BaseSelectTrigger {...props} className={cx('select-trigger', className)} data-size={size} data-active={active || undefined}>
      {children ?? <SelectValue />}
    </BaseSelectTrigger>
  )
}

type ContentProps = WithClass<ComponentProps<typeof BaseSelectContent>>

export function SelectContent({ className, side = 'bottom', align = 'start', sideOffset = 4, ...props }: ContentProps) {
  return <BaseSelectContent {...props} side={side} align={align} sideOffset={sideOffset} className={cx('popup select-content', className)} />
}

type ItemProps = Omit<WithClass<ComponentProps<typeof BaseSelectItem>>, 'children'> & {
  children: ReactNode
  /** Leading mark, such as a colour dot or an icon. */
  icon?: ReactNode
  /** Trailing text, such as how many results the option leaves. */
  meta?: ReactNode
}

/** One option. Its label is the children; the chosen one shows a check. */
export function SelectItem({ className, children, icon, meta, ...props }: ItemProps) {
  return (
    <BaseSelectItem {...props} className={cx('popup-item select-item', className)}>
      {icon}
      <span className="select-item-label">{children}</span>
      {meta != null && <span className="select-item-meta">{meta}</span>}
      <SelectItemIndicator className="select-check">
        <Check size={12} />
      </SelectItemIndicator>
    </BaseSelectItem>
  )
}
