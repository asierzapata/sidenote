import type { ComponentMeta } from '../../meta'

export const meta = {
  component: 'Form',
  kind: 'pattern',
  use: 'A form that stacks its fields with one rhythm, ending in `FormActions`.',
  whenNotToUse: [
    { when: 'Editing a document\'s own fields', why: 'Entries edit in place, never in a form (DESIGN.md).', instead: 'In-place editing in the reading measure' },
  ],
  example: '<Form onSubmit={save}>…<FormActions><Button type="submit" variant="primary">Save</Button></FormActions></Form>',
} satisfies ComponentMeta
