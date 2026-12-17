import type { ComponentMeta } from '../../meta'

export const meta = {
  component: 'Switch',
  kind: 'primitive',
  use: 'One setting that takes effect the moment it changes.',
  whenNotToUse: [
    { when: 'A choice saved with a button', why: 'A switch promises the change already happened.', instead: '`Checkbox` in a form' },
  ],
  example: '<Switch checked={on} onCheckedChange={setOn} aria-label="Sunday summary" />',
} satisfies ComponentMeta
