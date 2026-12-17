import type { ComponentMeta } from '../../meta'

export const meta = {
  component: 'Menu',
  kind: 'primitive',
  use: 'A list of actions behind a button, on the shared popup surface (popup color, radius md, floating shadow, no border; rows fill on hover), like an entry\'s ⋯ menu. `destructive` on an item draws it in danger red.',
  whenNotToUse: [
    { when: 'Choosing a value', why: 'A menu runs actions and forgets; it doesn\'t show what is chosen.', instead: '`Select`' },
  ],
  restyle: {
    MenuContent: ['layout', 'motion', 'container'],
  },
  example: '<MenuItem destructive onClick={remove}>Delete</MenuItem>',
} satisfies ComponentMeta
