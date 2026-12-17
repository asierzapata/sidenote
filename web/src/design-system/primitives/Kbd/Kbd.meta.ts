import type { ComponentMeta } from '../../meta'

export const meta = {
  component: 'Kbd',
  kind: 'primitive',
  use: 'A key in a shortcut hint (`size="sm"`) or a list of shortcuts (`size="md"`). `tone="primary"` marks the key of the selected item.',
  whenNotToUse: [
    { when: 'Code', why: 'A key cap reads as something to press, not to type.', instead: '`<code>`' },
  ],
  example: '<Kbd>⌘K</Kbd>',
} satisfies ComponentMeta
