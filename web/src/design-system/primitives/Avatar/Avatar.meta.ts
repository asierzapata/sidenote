import type { ComponentMeta } from '../../meta'

export const meta = {
  component: 'Avatar',
  kind: 'primitive',
  use: 'A person\'s initials on a round gray fill, from `name`, at `size` sm, md, lg or xl. One word gives one letter, several give the first and last; an emoji start shows only the emoji.',
  whenNotToUse: [
    { when: 'An agent', why: 'An agent is a color and a shape, never letters.', instead: '`AgentMark`' },
  ],
  restyle: {
    Avatar: ['layout', 'motion'],
  },
  example: '<Avatar name="Asier Zapata" />',
} satisfies ComponentMeta
