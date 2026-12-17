import type { ComponentMeta } from '../../meta'

export const meta = {
  component: 'Popover',
  kind: 'primitive',
  use: 'A small panel anchored to its trigger, like reading options. Size `PopoverContent` with a page class.',
  whenNotToUse: [
    { when: 'Anything that blocks the page', why: 'A popover closes on an outside click, so the person can lose a half-done task.', instead: '`Dialog`' },
  ],
  restyle: {
    PopoverContent: ['layout', 'motion', 'container'],
    PopoverTrigger: ['*'],
  },
  example: '<PopoverContent side="bottom" align="end" className="en-reader-popover">…</PopoverContent>',
} satisfies ComponentMeta
