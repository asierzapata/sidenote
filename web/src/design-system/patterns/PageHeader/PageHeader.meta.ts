import type { ComponentMeta } from '../../meta'

export const meta = {
  component: 'PageHeader',
  kind: 'pattern',
  use: 'The one bar at the top of a page, with the title preset and no rule under it: `PageHeaderLeading` (title and meta) and `PageHeaderActions`.',
  whenNotToUse: [
    { when: 'A heading inside a pane or side column', why: 'A second page bar breaks the one-bar-per-page rhythm.', instead: '`PaneHeader` or `Section`' },
  ],
  restyle: {
    // A bar whose content is the page's: a denser page may set its gutters and gaps.
    PageHeader: ['layout', 'motion', 'container'],
    PageHeaderActions: ['layout', 'motion', 'container'],
  },
  example: '<PageHeader><PageHeaderLeading><PageHeaderTitle>Agents</PageHeaderTitle></PageHeaderLeading><PageHeaderActions>…</PageHeaderActions></PageHeader>',
} satisfies ComponentMeta
