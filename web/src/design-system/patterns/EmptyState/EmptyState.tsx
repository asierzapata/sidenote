import type { ComponentProps, ReactNode } from 'react'
import './EmptyState.css'

export type EmptyStateProps = Omit<ComponentProps<'div'>, 'title'> & {
  /** One line on what is missing. Leave it out when the description says enough. */
  title?: ReactNode
  /** The way out, such as a button that resets filters or creates the first item. */
  action?: ReactNode
}

/** What a pane shows when it has nothing to list: what is missing, why, and what to do. */
export function EmptyState({ title, action, children, className, ...props }: EmptyStateProps) {
  return (
    <div {...props} className={className ? `empty-state ${className}` : 'empty-state'}>
      {title && <p className="empty-state-title">{title}</p>}
      {children && <p className="empty-state-description">{children}</p>}
      {action}
    </div>
  )
}
