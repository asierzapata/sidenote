import type { ComponentMeta } from '../../meta'

export const meta = {
  component: 'Select',
  kind: 'primitive',
  use: 'Choosing one of a list that doesn\'t fit in a segmented control. `SelectTrigger size="sm"` for a filter in a toolbar.',
  whenNotToUse: [
    { when: 'Running an action', why: 'A select holds a value; picking an item should not do something else.', instead: '`Menu`' },
  ],
  replaces: ['select'],
  restyle: {
    SelectContent: ['layout', 'motion', 'container'],
  },
  example: '<Select value={kind} onValueChange={setKind}><SelectTrigger size="sm" />…</Select>',
} satisfies ComponentMeta
