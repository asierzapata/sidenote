import type { ComponentMeta } from '../../meta'

export const meta = {
  component: 'EdgeOutline',
  kind: 'pattern',
  use: 'A long document\'s outline as a mark per heading on the left edge of its pane, opening to labels on hover or focus. `trailing` items (notes, history) come after the headings, dotted.',
  whenNotToUse: [
    { when: 'Phones', why: 'There is no hover edge on touch.', instead: 'A `Contents` popover from the top bar' },
  ],
  example: '<EdgeOutline items={outline} onSelect={jump} />',
} satisfies ComponentMeta
