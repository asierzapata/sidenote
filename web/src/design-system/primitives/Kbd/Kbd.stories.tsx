import preview from '../../../../.storybook/preview'
import '../Popup/Popup.css'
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

/** The fill is translucent, so the keys show on the popup surface in both themes. */
export const OnPopup = meta.story({
  render: () => (
    <div className="popup" style={{ display: 'inline-flex', gap: 'var(--space-4)' }}>
      <Kbd>↑</Kbd>
      <Kbd>↓</Kbd>
      <Kbd>↵</Kbd>
      <Kbd size="md">Esc</Kbd>
    </div>
  ),
})
