import type { ComponentMeta } from '../../meta'

export const meta = {
  component: 'ListRow',
  kind: 'pattern',
  use: 'Selectable rows in a `List`, with no separators: a fill card at radius md on hover and selection. (`ListItem`), with `ListRowBody`, `ListRowTop`, `ListRowTitle` and `ListRowDescription`.',
  whenNotToUse: [
    { when: 'A row that doesn\'t open or select anything', why: 'A ListRow is a button; a static row announces an action that isn\'t there.', instead: 'A plain `li` with hairline dividers, or `PropertyList`' },
  ],
  restyle: {
    // A row with one line of content may centre it.
    ListRow: ['layout', 'motion', 'align-items'],
  },
  example: '<ListItem><ListRow selected={id === picked} onClick={() => pick(id)}><ListRowBody>…</ListRowBody></ListRow></ListItem>',
} satisfies ComponentMeta
