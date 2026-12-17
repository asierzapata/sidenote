import type { ComponentMeta } from '../../meta'

export const meta = {
  component: 'Popover',
  kind: 'primitive',
  use: 'A small panel anchored to its trigger on the shared popup surface (no border, floating shadow), like reading options. Size `PopoverContent` with a page class; `unstyled` drops the surface for a panel with a look of its own, like the cite bubble\'s ink plate.',
  whenNotToUse: [
    { when: 'Anything that blocks the page', why: 'A popover closes on an outside click, so the person can lose a half-done task.', instead: '`Dialog`' },
  ],
  restyle: {
    // The design system draws nothing on a popover title; the page lays it out.
    PopoverTitle: ['*'],
    PopoverContent: ['layout', 'motion', 'container'],
    PopoverTrigger: ['*'],
  },
  example: '<PopoverContent side="bottom" align="end" className="en-reader-popover">…</PopoverContent>',
} satisfies ComponentMeta
