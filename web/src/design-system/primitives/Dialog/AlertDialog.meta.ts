import type { ComponentMeta } from '../../meta'

export const meta = {
  component: 'AlertDialog',
  kind: 'primitive',
  use: 'Confirming something that can\'t be undone, with `AlertDialogActions`.',
  whenNotToUse: [
    { when: 'Forms or content', why: 'An alert dialog interrupts; reading or filling in needs a calmer surface.', instead: '`Dialog`' },
  ],
  example: '<AlertDialogContent><AlertDialogTitle>Delete this agent?</AlertDialogTitle>…</AlertDialogContent>',
} satisfies ComponentMeta
