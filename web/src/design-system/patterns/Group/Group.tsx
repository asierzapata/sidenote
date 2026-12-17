import { Button as BaseButton } from '@ui-sdk/react/button'
import { useId, type ComponentProps, type ReactElement, type ReactNode } from 'react'
import { Eyebrow } from '../../primitives/Eyebrow/Eyebrow'
import { cx } from '../../lib/cx'
import './Group.css'

type GroupProps = Omit<ComponentProps<'div'>, 'className' | 'title'> & {
  className?: string
  /** A caption above the rows, in sentence case. It names the group for screen readers. */
  label?: ReactNode
  /** A line of small print under the rows. */
  footnote?: ReactNode
}

/** An inset list of rows on a gray fill: an optional caption above, GroupRows, an optional footnote below. */
export function Group({ className, label, footnote, children, ...props }: GroupProps) {
  const labelId = useId()
  const noteId = useId()
  return (
    <div {...props} className={cx('group', className)}>
      {label && (
        <Eyebrow id={labelId} className="group-label">
          {label}
        </Eyebrow>
      )}
      <ul className="group-list" aria-labelledby={label ? labelId : undefined} aria-describedby={footnote ? noteId : undefined}>
        {children}
      </ul>
      {footnote && (
        <p id={noteId} className="group-footnote">
          {footnote}
        </p>
      )}
    </div>
  )
}

type RowProps = Omit<ComponentProps<'li'>, 'className' | 'title' | 'onClick' | 'value'> & {
  className?: string
  /** An icon or an AgentMark or Avatar at `md` or smaller, in the leading slot. */
  lead?: ReactNode
  title: ReactNode
  /** One small secondary line under the title. */
  description?: ReactNode
  /** A value at the end of the row, like the current choice. */
  value?: ReactNode
  /** A control at the end of the row, like a Switch. Give it its own `aria-label`; the row isn't a button then. */
  control?: ReactNode
  /** `danger` draws the title in the danger red, for a destructive row. */
  tone?: 'neutral' | 'danger'
  /** Makes the row a link. */
  href?: string
  /** Makes the row a button. */
  onClick?: ComponentProps<typeof BaseButton>['onClick']
  /** The element the row renders, such as a router `<Link to="…" />`, which makes it a link. */
  render?: ReactElement
  /** The arrow at the end that says the row opens something. Defaults to on for links, off otherwise. */
  chevron?: boolean
  disabled?: boolean
}

const Chevron = () => (
  <svg className="group-row-chevron" width="8" height="14" viewBox="0 0 8 14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M1.5 1.5 7 7l-5.5 5.5" />
  </svg>
)

/** One row of a Group. Static by default; `href`, `render` or `onClick` makes it a link or a button. */
export function GroupRow({ className, lead, title, description, value, control, tone = 'neutral', href, onClick, render, chevron, disabled, ...props }: RowProps) {
  const isLink = Boolean(href || render)
  const interactive = isLink || Boolean(onClick)
  const showChevron = chevron ?? isLink

  const content = (
    <>
      {lead && <span className="group-row-lead">{lead}</span>}
      <span className="group-row-text">
        <span className="group-row-title">{title}</span>
        {description && <span className="group-row-description">{description}</span>}
      </span>
      {value && <span className="group-row-value">{value}</span>}
      {control && <span className="group-row-control">{control}</span>}
      {showChevron && <Chevron />}
    </>
  )

  return (
    <li {...props} className={cx('group-item', className)} data-has-lead={lead ? '' : undefined}>
      {interactive ? (
        <BaseButton
          className="group-row"
          data-tone={tone}
          disabled={disabled}
          onClick={onClick}
          render={render ?? (href ? <a href={href} /> : undefined)}
        >
          {content}
        </BaseButton>
      ) : (
        <div className="group-row" data-tone={tone} data-static="">
          {content}
        </div>
      )}
    </li>
  )
}
