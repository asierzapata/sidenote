import { expect } from 'storybook/test'
import preview from '../../../../.storybook/preview'
import { Field, FieldLabel } from '../Field/Field'
import { Switch } from './Switch'

const meta = preview.meta({ component: Switch })

export const InAField = meta.story({
  render: () => (
    <Field style={{ flexDirection: 'row', alignItems: 'center', gap: 'var(--space-12)' }}>
      <FieldLabel>Weekly look-back</FieldLabel>
      <Switch />
    </Field>
  ),
  play: async ({ canvas, userEvent }) => {
    const toggle = canvas.getByRole('switch', { name: 'Weekly look-back' })
    await userEvent.click(toggle)
    await expect(toggle).toBeChecked()
  },
})

export const Disabled = meta.story({ render: () => <Switch aria-label="Weekly look-back" defaultChecked disabled /> })
