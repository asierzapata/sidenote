import type { ComponentMeta } from '../../meta'

export const meta = {
  component: 'Badge',
  kind: 'primitive',
  use: 'A short status (`tone` needs, danger, positive, accent) or a count beside a tab (`size="sm"`).',
  whenNotToUse: [
    { when: 'A plain count in running text', why: 'A badge pulls the eye; a number in a sentence shouldn\'t.', instead: 'The `--type-data-small` preset' },
  ],
  example: '<Badge tone="needs">Missed run</Badge>',
} satisfies ComponentMeta
