import type { ComponentMeta } from '../../meta'

export const meta = {
  component: 'Eyebrow',
  kind: 'primitive',
  use: 'A sentence-case caption in tertiary gray over a group of content. Give it `render={<h2 />}` when it heads a section.',
  whenNotToUse: [
    { when: 'A page or pane title', why: 'Titles are light sans at title size; an eyebrow under-ranks the heading.', instead: '`PageHeader` or `PaneHeader`' },
  ],
  example: '<Eyebrow render={<h2 />}>Keyboard</Eyebrow>',
} satisfies ComponentMeta
