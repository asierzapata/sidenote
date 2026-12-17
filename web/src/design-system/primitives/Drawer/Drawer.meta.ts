import type { ComponentMeta } from '../../meta'

export const meta = {
  component: 'Drawer',
  kind: 'primitive',
  use: 'A panel from an edge, radius lg on a scrim, with no border or shadow and a round close button: a bottom sheet on phones, a side panel on desktop. Fill it with `DrawerHeader` and `DrawerBody`.',
  whenNotToUse: [
    { when: 'Short choices on phones', why: 'Menu and Select already turn into sheets by themselves.', instead: '`Menu` or `Select`' },
  ],
  restyle: {
    DrawerHeader: ['layout', 'motion', 'container'],
    DrawerContent: ['layout', 'motion', 'container'],
    DrawerBody: ['layout', 'motion', 'container'],
  },
  example: '<DrawerContent initialFocus="content"><DrawerHeader><DrawerTitle>Preferences</DrawerTitle></DrawerHeader>…</DrawerContent>',
} satisfies ComponentMeta
