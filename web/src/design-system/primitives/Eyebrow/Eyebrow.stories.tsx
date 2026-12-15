import { expect } from 'storybook/test'
import preview from '../../../../.storybook/preview'
import { Eyebrow } from './Eyebrow'

const meta = preview.meta({
  component: Eyebrow,
  args: { children: 'Coming back' },
})

export const Tertiary = meta.story({})

export const Secondary = meta.story({ args: { tone: 'secondary' } })

export const Primary = meta.story({ args: { tone: 'primary' } })

export const AsHeading = meta.story({
  args: { render: <h2 />, children: 'Due' },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('heading', { level: 2, name: 'Due' })).toHaveClass('eyebrow')
  },
})

export const OverBody = meta.story({
  render: (args) => (
    <section style={{ display: 'grid', gap: 'var(--space-8)', maxWidth: 360 }}>
      <Eyebrow {...args} render={<h2 />}>Happened</Eyebrow>
      <p style={{ margin: 0 }}>Three entries were written while you were away.</p>
    </section>
  ),
})
