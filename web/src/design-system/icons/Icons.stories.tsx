import type { ComponentType } from 'react'
import preview from '../../../.storybook/preview'
import * as Icons from './Icons'

const meta = preview.meta({})

// Some icons take state (the chevron's `open`); the gallery draws each in its resting state.
const all = Object.entries(Icons) as unknown as [string, ComponentType<{ size?: number; open?: boolean }>][]

/** Every icon the app draws, at the 15px it uses in buttons. */
export const Gallery = meta.story({
  render: () => (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: 'var(--space-16)' }}>
      {all.map(([name, Icon]) => (
        <div key={name} style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-8)', font: 'var(--type-caption)' }}>
          <Icon size={15} open={false} />
          {name}
        </div>
      ))}
    </div>
  ),
})
