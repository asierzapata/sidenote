import { expect, fn } from 'storybook/test'
import preview from '../../../../.storybook/preview'
import { Button } from '../../primitives/Button/Button'
import { Field, FieldLabel } from '../../primitives/Field/Field'
import { Input } from '../../primitives/Input/Input'
import { Form, FormActions } from './Form'

const meta = preview.meta({ component: Form, args: { onSubmit: fn((e) => e.preventDefault()) } })

export const Rename = meta.story({
  render: (args) => (
    <div style={{ maxWidth: 320 }}>
      <Form {...args}>
        <Field>
          <FieldLabel>Rename to</FieldLabel>
          <Input defaultValue="deploys" />
        </Field>
        <FormActions>
          <Button size="sm" variant="primary" type="submit">
            Rename
          </Button>
        </FormActions>
      </Form>
    </div>
  ),
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Rename' }))
    await expect(args.onSubmit).toHaveBeenCalled()
  },
})
