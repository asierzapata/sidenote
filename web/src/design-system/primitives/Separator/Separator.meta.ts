import type { ComponentMeta } from '../../meta'

export const meta = {
  component: 'Separator',
  kind: 'primitive',
  use: 'A hairline between two groups of content.',
  whenNotToUse: [
    { when: 'A border that belongs to a component\'s own box', why: 'A separate element drifts from the box it edges.', instead: 'A `border` with `--color-hairline` on that box' },
  ],
  example: '<Separator />',
} satisfies ComponentMeta
