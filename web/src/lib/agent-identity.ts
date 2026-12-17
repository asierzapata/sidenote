// An agent's mark (a palette color and a shape) from what the API stores: one `color` string,
// a hex. The API has no shape field yet, so a shape is derived from the agent's id, unless this
// browser holds a choice made in the agent form (see `setShapeOverride`).

import { useSyncExternalStore } from 'react'
import {
  AGENT_MARK_COLORS,
  AGENT_MARK_SHAPES,
  LEGACY_AGENT_HEX,
  type AgentMarkColor,
  type AgentMarkShape,
} from '../design-system/primitives/AgentMark/agent-marks'

/** The hex the agent form writes for each palette color: one hex per name, so it reads back. */
export const AGENT_COLOR_HEX: Record<AgentMarkColor, string> = {
  ink: '#111111',
  brown: '#8b5e3c',
  red: '#e5484d',
  orange: '#ee7733',
  amber: '#f0a030',
  green: '#3fb36b',
  teal: '#3fb5a0',
  blue: '#3b82f6',
  purple: '#8b5cf6',
  pink: '#ec4899',
  gray: '#777777',
}

const NAME_BY_HEX: Record<string, AgentMarkColor> = Object.fromEntries(
  Object.entries(AGENT_COLOR_HEX).map(([name, hex]) => [hex, name as AgentMarkColor]),
)

function hash(n: number): number {
  let h = Math.imul(n + 1, 2654435761) >>> 0
  h ^= h >>> 15
  return h
}

/** The palette color for a stored value: a palette hex, a pre-palette hex, else a stable pick. */
export function agentColorName(stored: string, id = 0): AgentMarkColor {
  const hex = stored.trim().toLowerCase()
  return NAME_BY_HEX[hex] ?? LEGACY_AGENT_HEX[hex] ?? AGENT_MARK_COLORS[hash(id) % AGENT_MARK_COLORS.length]!
}

const KEY = 'sidenote.agent-shapes'

function overrides(): Record<string, AgentMarkShape> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}')
  } catch {
    return {}
  }
}

/** The default shape for an agent: stable, from its id. */
export function defaultAgentShape(id: number): AgentMarkShape {
  return AGENT_MARK_SHAPES[(hash(id) >>> 4) % AGENT_MARK_SHAPES.length]!
}

export function agentShape(id: number): AgentMarkShape {
  const stored = overrides()[String(id)]
  return stored && AGENT_MARK_SHAPES.includes(stored) ? stored : defaultAgentShape(id)
}

const listeners = new Set<() => void>()
let version = 0

/** Re-renders the caller when a shape is chosen in this window. */
export function useAgentShapes() {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    () => version,
  )
}

/** Keeps a shape chosen in the agent form in this browser; `null` goes back to the default. */
export function setShapeOverride(id: number, shape: AgentMarkShape | null) {
  const all = overrides()
  if (shape && shape !== defaultAgentShape(id)) all[String(id)] = shape
  else delete all[String(id)]
  try {
    localStorage.setItem(KEY, JSON.stringify(all))
  } catch {
    // Private mode: the shape falls back to the default.
  }
  version += 1
  listeners.forEach((fn) => fn())
}

/** The AgentMark props for an agent record. */
export function agentMark(agent: { id: number; color: string }): { color: AgentMarkColor; shape: AgentMarkShape } {
  return { color: agentColorName(agent.color, agent.id), shape: agentShape(agent.id) }
}

/** The CSS color of an agent's palette color, for a tick or a swatch that isn't a whole mark. */
export function agentColorVar(agent: { id: number; color: string }): string {
  return `var(--color-agent-${agentColorName(agent.color, agent.id)})`
}
