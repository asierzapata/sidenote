import preview from '../../../../.storybook/preview'
import { Kbd } from './Kbd'

const meta = preview.meta({ component: Kbd })

export const Hint = meta.story({
  render: () => (
    <p style={{ margin: 0, font: 'var(--type-footnote)', color: 'var(--color-text-secondary)' }}>
      <Kbd>J</Kbd> <Kbd>K</Kbd> move · <Kbd>↵</Kbd> open · <Kbd>⌘K</Kbd> search
    </p>
  ),
})

export const InAList = meta.story({
  render: () => (
    <div style={{ display: 'flex', gap: 'var(--space-4)' }}>
      <Kbd size="md">⇧</Kbd>
      <Kbd size="md">D</Kbd>
    </div>
  ),
})

/** The key of the selected item reads in full ink. */
export const Selected = meta.story({
  render: () => (
    <div style={{ display: 'flex', gap: 'var(--space-4)' }}>
      <Kbd tone="primary">1</Kbd>
      <Kbd>2</Kbd>
      <Kbd>3</Kbd>
    </div>
  ),
})
