import type { ComponentMeta } from '../../meta'

export const meta = {
  component: 'Popup',
  kind: 'primitive',
  use: 'The floating surface under every `PopoverContent`, `MenuContent` and `SelectContent`: popup color, radius md, floating shadow, no border, a bottom sheet on phones. It is CSS only: a page never writes `popup` or `popup-item`, it takes the surface from those parts and sizes it with a class on them.',
  whenNotToUse: [
    { when: 'A panel the person must answer before going on', why: 'A popup closes on an outside click.', instead: '`Dialog`' },
    { when: 'A row or a card on the page', why: 'The popup surface floats; a fill sits in the flow.', instead: '`Group`' },
  ],
  // No component to read call sites from: these classes stand in for it in page stylesheets.
  classes: { popup: 'Popup', 'popup-item': 'PopupItem' },
  restyle: {
    Popup: ['layout', 'motion', 'container'],
    PopupItem: ['layout', 'motion'],
  },
  example: '<PopoverContent side="bottom" align="end" className="label-menu">…</PopoverContent>',
} satisfies ComponentMeta
