import type { ComponentProps } from 'react'
import './PageHeader.css'

const join = (base: string, extra?: string) => (extra ? `${base} ${extra}` : base)

/** The bar across the top of a page: what the page is on the left, what you can do on the right. */
export function PageHeader({ className, ...props }: ComponentProps<'header'>) {
  return <header {...props} className={join('page-header', className)} />
}

/** The left side: the title, its meta and anything that qualifies it, such as an active filter. Truncates before the actions do. */
export function PageHeaderLeading({ className, ...props }: ComponentProps<'div'>) {
  return <div {...props} className={join('page-header-leading', className)} />
}

/** The page's name, its one h1. */
export function PageHeaderTitle({ className, ...props }: ComponentProps<'h1'>) {
  return <h1 {...props} className={join('page-header-title', className)} />
}

/** A count or status line beside the title. */
export function PageHeaderMeta({ className, ...props }: ComponentProps<'span'>) {
  return <span {...props} className={join('page-header-meta', className)} />
}

/** The right side: filters and actions for the whole page. Never shrinks. Mark a button's caption
 * `data-label-collapse` and it hides below a 720px header, leaving the icon. */
export function PageHeaderActions({ className, ...props }: ComponentProps<'div'>) {
  return <div {...props} className={join('page-header-actions', className)} />
}
