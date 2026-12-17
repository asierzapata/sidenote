import type { ComponentMeta } from '../../meta'

export const meta = {
  component: 'Checkbox',
  kind: 'primitive',
  use: 'Ticking something off, like a task. Name it with `aria-label`.',
  whenNotToUse: [
    { when: 'Settings', why: 'A setting takes effect at once, which a switch says and a checkbox doesn\'t.', instead: '`Switch`' },
  ],
  example: '<Checkbox checked={done} onCheckedChange={toggle} aria-label="Done" />',
} satisfies ComponentMeta
