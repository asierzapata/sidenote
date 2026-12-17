import type { ComponentMeta } from '../../meta'

export const meta = {
  component: 'Section',
  kind: 'pattern',
  use: 'A titled group in a side column or a pane: a sentence-case caption row with optional `meta`, then content.',
  whenNotToUse: [
    { when: 'The top of a page', why: 'The page title belongs to the one page bar.', instead: '`PageHeader`' },
  ],
  restyle: {
    // The page decides a section's gutters.
    Section: ['layout', 'motion', 'container'],
  },
  example: '<Section title="Happened" meta={<SectionMeta>{n}</SectionMeta>}>…</Section>',
} satisfies ComponentMeta
