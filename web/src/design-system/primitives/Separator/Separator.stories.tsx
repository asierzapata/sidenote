import preview from '../../../../.storybook/preview'
import { Separator } from './Separator'

const meta = preview.meta({ component: Separator })

export const BetweenSections = meta.story({
  render: () => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-16)', maxWidth: 360 }}>
      <p style={{ margin: 0 }}>Credentials</p>
      <Separator />
      <p style={{ margin: 0 }}>Last 30 days</p>
    </div>
  ),
})

export const Vertical = meta.story({
  render: () => (
    <div style={{ display: 'flex', gap: 'var(--space-12)', height: 20 }}>
      <span>Feed</span>
      <Separator orientation="vertical" />
      <span>Tasks</span>
    </div>
  ),
})
