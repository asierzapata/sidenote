// Who wrote or did something, as a mark: an agent's color and shape (the only color in the
// UI), or a quiet gray dot for you and for Sidenote itself.

import { AgentMark } from '../design-system/primitives/AgentMark/AgentMark'
import type { Author } from '../lib/api'
import { agentMark, useAgentShapes } from '../lib/agent-identity'

/** An agent's mark at the size of a line of text. Use it wherever an agent is meant. */
export function AgentDot({ agent, size = 'sm' }: { agent: { id: number; color: string }; size?: 'sm' | 'md' }) {
  useAgentShapes()
  return <AgentMark {...agentMark(agent)} size={size} />
}

/** The mark of an entry's author or an event's actor. */
export function AuthorMark({ author }: { author: Author }) {
  if (author.kind === 'agent') return <AgentDot agent={author} />
  return <span className="dot" aria-hidden="true" />
}
