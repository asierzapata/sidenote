import type { ComponentProps } from 'react'
import { cx } from '../../lib/cx'
import type { AgentMarkSize } from '../AgentMark/agent-marks'
import { initialsOf } from './initials'
import './Avatar.css'

type Props = Omit<ComponentProps<'span'>, 'className' | 'children'> & {
  className?: string
  /** The name the initials come from. */
  name: string
  size?: AgentMarkSize
  /** The accessible name. Leave it out when the name is shown beside the avatar. */
  label?: string
}

/** A round fill with a person's initials, for someone who isn't an agent. */
export function Avatar({ className, name, size = 'md', label, ...props }: Props) {
  return (
    <span
      {...props}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      data-size={size}
      className={cx('avatar', className)}
    >
      {initialsOf(name, size === 'sm' ? 1 : 2)}
    </span>
  )
}
