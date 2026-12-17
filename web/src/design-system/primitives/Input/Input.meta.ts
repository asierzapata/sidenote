import type { ComponentMeta } from '../../meta'

export const meta = {
  component: 'Input',
  kind: 'primitive',
  use: 'Text a person types into a form (`Input`, `Textarea`). A fill with no border, a 2px ring on focus. `size="lg"` for a field that is the whole page, like sign-in; `shape="pill"` for a search-like single line.',
  whenNotToUse: [
    { when: 'A text surface with its own look, like the capture line or the title editor', why: 'The form field look would fight the surface it sits in.', instead: 'ui-sdk\'s input directly' },
  ],
  example: '<Input value={name} onValueChange={setName} />',
} satisfies ComponentMeta
