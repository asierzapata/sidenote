import type { ComponentMeta } from '../../meta'

export const meta = {
  component: 'PageHeader',
  kind: 'pattern',
  use: 'The one bar at the top of a page: `PageHeaderLeading` (title and meta) and `PageHeaderActions`.',
  whenNotToUse: [
    { when: 'A heading inside a pane or side column', why: 'A second page bar breaks the one-bar-per-page rhythm.', instead: '`PaneHeader` or `Section`' },
  ],
  example: '<PageHeader><PageHeaderLeading><PageHeaderTitle>Agents</PageHeaderTitle></PageHeaderLeading><PageHeaderActions>…</PageHeaderActions></PageHeader>',
} satisfies ComponentMeta
