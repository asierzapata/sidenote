import type { ComponentProps, ReactNode } from 'react'
import { cx } from '../../lib/cx'
import './SplitPane.css'

type Div = Omit<ComponentProps<'div'>, 'className'> & { className?: string }

/** A list beside an inspector for the item chosen in it. On phones the inspector hides and
 *  the page shows the chosen item in a Drawer instead. */
export function SplitPane({ className, ...props }: Div) {
  return <div {...props} className={cx('split-pane', className)} />
}

/** The scrolling list side. Name it with aria-label. */
export function SplitPaneList({ className, ...props }: Omit<ComponentProps<'section'>, 'className'> & { className?: string }) {
  return <section {...props} className={cx('split-pane-list', className)} />
}

/** The inspector side. Name it with aria-label. */
export function SplitPaneInspector({ className, ...props }: Omit<ComponentProps<'aside'>, 'className'> & { className?: string }) {
  return <aside {...props} className={cx('split-pane-inspector', className)} />
}

/** One stack of content in an inspector or a drawer: a PaneHeader, then sections. */
export function PaneSection({ className, ...props }: Div) {
  return <div {...props} className={cx('pane-section', className)} />
}

type HeaderProps = Omit<ComponentProps<'div'>, 'className' | 'title'> & {
  className?: string
  title: ReactNode
  /** Sits before the title, such as an avatar or a colour dot. */
  leading?: ReactNode
  /** A small line above the title, such as an eyebrow saying what is being made. Takes the
   *  place of `leading`. */
  overline?: ReactNode
  /** Buttons at the end of the row. */
  actions?: ReactNode
  /** Shown as a tooltip when the title is cut off. */
  fullTitle?: string
}

/** The title row of a pane: what the pane shows, with its actions. */
export function PaneHeader({ className, title, leading, overline, actions, fullTitle, ...props }: HeaderProps) {
  const heading = (
    <h2 className="pane-title" title={fullTitle} dir="auto">
      {title}
    </h2>
  )
  return (
    <div {...props} className={cx('pane-header', className)}>
      {overline ? (
        <div className="pane-header-heading">
          {overline}
          {heading}
        </div>
      ) : (
        <div className="pane-header-ident">
          {leading}
          {heading}
        </div>
      )}
      {actions}
    </div>
  )
}

/** A sentence under a pane's title that says what the pane is for. */
export function PaneLede({ className, ...props }: ComponentProps<'p'>) {
  return <p {...props} className={cx('pane-lede', className)} />
}
