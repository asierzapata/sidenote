import { Button as BaseButton } from '@ui-sdk/react/button'
import type { ComponentProps } from 'react'
import './ListRow.css'

const join = (base: string, extra?: string) => (extra ? `${base} ${extra}` : base)

/** A list of rows, each a ListItem holding one ListRow. */
export function List({ className, ...props }: ComponentProps<'ul'>) {
  return <ul {...props} className={join('list', className)} />
}

export function ListItem({ className, ...props }: ComponentProps<'li'>) {
  return <li {...props} className={join('list-item', className)} />
}

export type ListRowProps = Omit<ComponentProps<typeof BaseButton>, 'className'> & {
  className?: string
  /** The row whose details are open beside the list. */
  selected?: boolean
}

/** One row you can open: an optional gutter (a time or a count), then a ListRowBody. The gutter
 * column folds away on phones. */
export function ListRow({ className, selected, ...props }: ListRowProps) {
  return <BaseButton {...props} className={join('list-row', className)} data-selected={selected || undefined} />
}

/** The row's text, stacked: a ListRowTop over a ListRowDescription. */
export function ListRowBody({ className, ...props }: ComponentProps<'span'>) {
  return <span {...props} className={join('list-row-body', className)} />
}

/** The first line: the title with anything that sits beside it, such as a dot or a tag. */
export function ListRowTop({ className, ...props }: ComponentProps<'span'>) {
  return <span {...props} className={join('list-row-top', className)} />
}

export function ListRowTitle({ className, ...props }: ComponentProps<'span'>) {
  return <span {...props} className={join('list-row-title', className)} />
}

/** One line under the title, cut with an ellipsis. */
export function ListRowDescription({ className, ...props }: ComponentProps<'span'>) {
  return <span {...props} className={join('list-row-description', className)} />
}
