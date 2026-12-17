export const AGENT_MARK_COLORS = ['ink', 'brown', 'red', 'orange', 'amber', 'green', 'teal', 'blue', 'purple', 'pink', 'gray'] as const
export type AgentMarkColor = (typeof AGENT_MARK_COLORS)[number]

export const AGENT_MARK_SHAPES = ['circle', 'squircle', 'capsule', 'triangle', 'hexagon', 'drop', 'cloud', 'blob'] as const
export type AgentMarkShape = (typeof AGENT_MARK_SHAPES)[number]

export const AGENT_MARK_SIZES = ['sm', 'md', 'lg', 'xl'] as const
export type AgentMarkSize = (typeof AGENT_MARK_SIZES)[number]

/** The nearest palette color for each hex the agent form offered before the Grok-soft palette. */
export const LEGACY_AGENT_HEX: Record<string, AgentMarkColor> = {
  '#2f5fa3': 'blue',
  '#2d7350': 'green',
  '#6b5ba8': 'purple',
  '#9e5516': 'orange',
  '#8a6d1f': 'amber',
  '#2f7f87': 'teal',
  '#a33f6b': 'pink',
}
