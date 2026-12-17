import type { ComponentMeta } from '../../meta'

export const meta = {
  component: 'Button',
  kind: 'primitive',
  use: 'Any action: `variant` primary (the ink pill), secondary (a fill pill), quiet (text, a fill on hover) or float (a round canvas button with the floating shadow, with `iconOnly`), `tone` danger or muted (the tertiary ink, for attach and clear), `size` sm or md, `iconOnly` (round) with an `aria-label`, `voice="label"` for the caption size, `touch` for an action a thumb taps in a row (40px on phones). A ui-sdk trigger that should look like one takes `render={<Button … />}`.',
  whenNotToUse: [
    { when: 'Navigating to another page', why: 'A button announces an action; a link can open in a new tab and shows its address.', instead: 'A link, or `<Button render={<a href="…" />}>` when it must look like a button' },
  ],
  replaces: ['button'],
  example: '<Button variant="primary" size="sm" onClick={() => openCreate()}>New agent</Button>',
} satisfies ComponentMeta
