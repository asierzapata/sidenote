import { expect } from 'storybook/test'
import preview from '../../../../.storybook/preview'
import { Avatar } from './Avatar'
import { initialsOf } from './initials'
import { AGENT_MARK_SIZES } from '../AgentMark/agent-marks'

const meta = preview.meta({ component: Avatar })

const row = { display: 'flex', gap: 'var(--space-16)', alignItems: 'center', flexWrap: 'wrap' } as const

export const Default = meta.story({
  args: { name: 'Asier Zapata', label: 'Asier Zapata' },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('img', { name: 'Asier Zapata' })).toHaveTextContent('AZ')
  },
})

export const AllSizes = meta.story({
  render: () => (
    <div style={row}>
      {AGENT_MARK_SIZES.map((s) => (
        <Avatar key={s} name="Maria Garcia Lopez" size={s} />
      ))}
    </div>
  ),
})

export const WorstCaseNames = meta.story({
  render: () => (
    <div style={row}>
      {['Madonna', 'ada lovelace', 'Jean-Luc Picard-Smith the Third', '🚀 Launch team', '山田 太郎', 'محمد علي', '  ', '@@@', '李', 'Zoë Ångström'].map((n) => (
        <Avatar key={n} name={n} size="lg" />
      ))}
    </div>
  ),
  play: async () => {
    await expect(initialsOf('Madonna')).toBe('M')
    await expect(initialsOf('ada lovelace')).toBe('AL')
    await expect(initialsOf('Jean-Luc Picard-Smith the Third')).toBe('JT')
    await expect(initialsOf('🚀 Launch team')).toBe('🚀')
    await expect(initialsOf('山田 太郎')).toBe('山太')
    await expect(initialsOf('  ')).toBe('?')
    await expect(initialsOf('@@@')).toBe('?')
    await expect(initialsOf('Zoë Ångström')).toBe('ZÅ')
  },
})
