import type { ComponentMeta } from '../../meta'

export const meta = {
  component: 'Field',
  kind: 'primitive',
  use: 'Labelling a form control and showing its hint and error (`FieldLabel`, `FieldDescription`, `FieldError`). `FieldGroup` labels a set of controls that isn\'t one input.',
  whenNotToUse: [
    { when: 'Text that isn\'t attached to a control', why: 'Field wires the label to its control for screen readers; without one it names nothing.', instead: 'Plain text, or `Eyebrow` for a group label' },
  ],
  example: '<Field><FieldLabel>Name</FieldLabel><Input /></Field>',
} satisfies ComponentMeta
