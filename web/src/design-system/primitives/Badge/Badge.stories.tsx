import preview from '../../../../.storybook/preview'
import { Badge } from './Badge'

const meta = preview.meta({ component: Badge })

export const Tones = meta.story({
  render: () => (
    <div style={{ display: 'flex', gap: 'var(--space-8)', alignItems: 'center' }}>
      <Badge>Draft</Badge>
      <Badge tone="needs">Needs you</Badge>
      <Badge tone="danger">Urgent</Badge>
      <Badge tone="positive">Done</Badge>
      <Badge tone="accent">New</Badge>
    </div>
  ),
})

export const Count = meta.story({
  render: () => (
    <div style={{ display: 'flex', gap: 'var(--space-12)', alignItems: 'center', font: 'var(--type-footnote)' }}>
      <span>
        Notes <Badge size="sm">3</Badge>
      </span>
      <span>
        History <Badge size="sm" tone="accent">12</Badge>
      </span>
    </div>
  ),
})
