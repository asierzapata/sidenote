import type { ComponentMeta } from '../../meta'

export const meta = {
  component: 'Badge',
  kind: 'primitive',
  use: 'A short status in a gray pill, or a count beside a tab (`size="sm"`). `tone="danger"` only turns the text red and adds a dot; every other tone looks neutral.',
  whenNotToUse: [
    { when: 'A plain count in running text', why: 'A badge pulls the eye; a number in a sentence shouldn\'t.', instead: 'The `--type-data-small` preset' },
  ],
  example: '<Badge tone="danger">Missed run</Badge>',
} satisfies ComponentMeta
