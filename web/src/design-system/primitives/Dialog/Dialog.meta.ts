import type { ComponentMeta } from '../../meta'

export const meta = {
  component: 'Dialog',
  kind: 'primitive',
  use: 'A centred panel over the page, radius lg on a scrim, with no border or shadow and a round close button (`DialogCloseButton`). Size or lay out `DialogContent` with a page class; `unstyled` for a surface of its own, such as the command palette.',
  whenNotToUse: [
    { when: 'Asking to confirm', why: 'A confirmation needs the alert role and a forced choice.', instead: '`AlertDialog`' },
  ],
  restyle: {
    DialogContent: ['layout', 'motion', 'container'],
  },
  example: '<DialogContent className="sc-dialog"><DialogTitle>Keyboard shortcuts</DialogTitle>…</DialogContent>',
} satisfies ComponentMeta
