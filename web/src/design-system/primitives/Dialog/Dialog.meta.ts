import type { ComponentMeta } from '../../meta'

export const meta = {
  component: 'Dialog',
  kind: 'primitive',
  use: 'A centred panel over the page, radius lg on a scrim, with no border or shadow and a round close button (`DialogCloseButton`). Size or lay out `DialogContent` with a page class; `unstyled` only for the surfaces its `unstyledAllowed` names, such as the command palette.',
  whenNotToUse: [
    { when: 'Asking to confirm', why: 'A confirmation needs the alert role and a forced choice.', instead: '`AlertDialog`' },
  ],
  unstyledAllowed: {
    'cp-shell': 'The command palette is two panes (results and a preview) on the popup surface with its own radius and shadow, not a titled dialog.',
    'prose-lightbox-content': 'The image lightbox shows the picture alone on the scrim: no panel, padding or title.',
  },
  restyle: {
    DialogContent: ['layout', 'motion', 'container'],
  },
  example: '<DialogContent className="sc-dialog"><DialogTitle>Keyboard shortcuts</DialogTitle>…</DialogContent>',
} satisfies ComponentMeta
