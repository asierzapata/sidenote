import type { ComponentMeta } from '../../meta'

export const meta = {
  component: 'PropertyList',
  kind: 'pattern',
  use: 'Facts about one thing, label left and value right (`Property`, `tone="needs"` for a value waiting on the owner, set in weight 500).',
  whenNotToUse: [
    { when: 'Values the person edits here', why: 'Detail screens edit in place from the meta line, not in a property strip (DESIGN.md).', instead: 'The value with its picker in a `Popover`' },
  ],
  example: '<PropertyList><Property label="Last run">{when}</Property></PropertyList>',
} satisfies ComponentMeta
