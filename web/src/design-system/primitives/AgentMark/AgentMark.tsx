import type { ComponentProps, ReactElement } from 'react'
import { cx } from '../../lib/cx'
import type { AgentMarkColor, AgentMarkShape, AgentMarkSize } from './agent-marks'
import './AgentMark.css'

const SHAPES: Record<AgentMarkShape, ReactElement> = {
  circle: <circle cx="50" cy="50" r="46" />,
  squircle: <rect x="4" y="4" width="92" height="92" rx="30" />,
  capsule: <rect x="4" y="22" width="92" height="56" rx="28" />,
  triangle: <path d="M43.1 20.2Q50 8 56.9 20.2L86.1 71.8Q93 84 79 84L21 84Q7 84 13.9 71.8Z" />,
  hexagon: <path d="M39.6 10Q50 4 60.4 10L79.4 21Q89.8 27 89.8 39L89.8 61Q89.8 73 79.4 79L60.4 90Q50 96 39.6 90L20.6 79Q10.2 73 10.2 61L10.2 39Q10.2 27 20.6 21Z" />,
  drop: <path d="M50 4C50 4 84 40 84 62A34 34 0 0 1 16 62C16 40 50 4 50 4Z" />,
  cloud: <path d="M30 84C12 84 4 70 8 58C12 46 24 42 30 44C32 26 48 14 64 18C80 22 84 34 82 44C94 46 98 62 92 74C88 82 80 84 74 84Z" />,
  blob: <path d="M52 6C76 4 96 24 94 50C92 78 72 96 46 94C20 92 4 72 8 46C12 22 30 8 52 6Z" />,
}

type Props = Omit<ComponentProps<'span'>, 'className' | 'children'> & {
  className?: string
  color: AgentMarkColor
  shape?: AgentMarkShape
  size?: AgentMarkSize
  /** The accessible name. Leave it out when the agent's name is shown beside the mark. */
  label?: string
  /** A dot at the bottom-right corner: `online` is filled, `quiet` is an outline. */
  status?: 'online' | 'quiet'
}

/** An agent's identity: a color and a shape. The only color in the interface besides danger. */
export function AgentMark({ className, color, shape = 'circle', size = 'md', label, status, ...props }: Props) {
  const name = label && status ? `${label}, ${status}` : label
  return (
    <span
      {...props}
      role={name ? 'img' : undefined}
      aria-label={name}
      aria-hidden={name ? undefined : true}
      data-color={color}
      data-shape={shape}
      data-size={size}
      className={cx('agent-mark', className)}
    >
      <svg viewBox="0 0 100 100" className="agent-mark-svg" focusable="false" aria-hidden="true">
        <g className="agent-mark-shape">{SHAPES[shape]}</g>
      </svg>
      {status && <span className="agent-mark-status" data-status={status} />}
    </span>
  )
}

/** Marks that overlap in a row, like the agents on one entry. Name the set with `label`. */
export function AgentMarkGroup({ className, label, ...props }: ComponentProps<'span'> & { label?: string }) {
  return (
    <span
      {...props}
      role={label ? 'group' : undefined}
      aria-label={label}
      className={cx('agent-mark-group', className)}
    />
  )
}
