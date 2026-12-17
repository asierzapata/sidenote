import { expect } from 'storybook/test'
import preview from '../../../../.storybook/preview'
import { AgentMark, AgentMarkGroup } from './AgentMark'
import { AGENT_MARK_COLORS, AGENT_MARK_SHAPES, AGENT_MARK_SIZES } from './agent-marks'

const meta = preview.meta({ component: AgentMark })

const row = { display: 'flex', gap: 'var(--space-16)', alignItems: 'center', flexWrap: 'wrap' } as const

export const Default = meta.story({
  args: { color: 'blue', shape: 'squircle', label: 'Daily brief' },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('img', { name: 'Daily brief' })).toBeInTheDocument()
  },
})

export const AllColors = meta.story({
  render: () => (
    <div style={row}>
      {AGENT_MARK_COLORS.map((c) => (
        <AgentMark key={c} color={c} size="lg" shape="circle" />
      ))}
    </div>
  ),
})

export const AllShapes = meta.story({
  render: () => (
    <div style={row}>
      {AGENT_MARK_SHAPES.map((s, i) => (
        <AgentMark key={s} color={AGENT_MARK_COLORS[i + 2] ?? 'ink'} shape={s} size="xl" />
      ))}
    </div>
  ),
})

export const AllSizes = meta.story({
  render: () => (
    <div style={row}>
      {AGENT_MARK_SIZES.map((s) => (
        <AgentMark key={s} color="purple" shape="blob" size={s} />
      ))}
    </div>
  ),
})

export const WithStatus = meta.story({
  render: () => (
    <div style={row}>
      <AgentMark color="green" shape="drop" size="lg" status="online" label="Health check" />
      <AgentMark color="orange" shape="cloud" size="lg" status="quiet" label="Friction report" />
      <AgentMark color="ink" shape="hexagon" size="sm" status="online" label="Small" />
    </div>
  ),
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('img', { name: 'Health check, online' })).toBeInTheDocument()
    await expect(canvas.getByRole('img', { name: 'Friction report, quiet' })).toBeInTheDocument()
  },
})

export const Group = meta.story({
  render: () => (
    <div style={row}>
      <AgentMarkGroup label="Three agents">
        <AgentMark color="blue" shape="circle" size="lg" />
        <AgentMark color="pink" shape="squircle" size="lg" />
        <AgentMark color="amber" shape="triangle" size="lg" />
      </AgentMarkGroup>
      <AgentMarkGroup>
        <AgentMark color="ink" shape="capsule" />
        <AgentMark color="teal" shape="drop" />
        <AgentMark color="brown" shape="blob" />
      </AgentMarkGroup>
    </div>
  ),
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('group', { name: 'Three agents' })).toBeInTheDocument()
  },
})
