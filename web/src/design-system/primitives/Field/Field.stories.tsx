import { useState } from 'react'
import { expect } from 'storybook/test'
import preview from '../../../../.storybook/preview'
import { Input } from '../Input/Input'
import { SegmentedControl, SegmentedControlItem } from '../SegmentedControl/SegmentedControl'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from './Field'

const meta = preview.meta({ component: Field, decorators: [(Story) => <div style={{ maxWidth: 320 }}><Story /></div>] })

export const WithDescription = meta.story({
  render: () => (
    <Field>
      <FieldLabel>Name</FieldLabel>
      <Input placeholder="prod-monitor" />
      <FieldDescription>Lowercase, with dashes. Agents sign their entries with it.</FieldDescription>
    </Field>
  ),
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('textbox', { name: 'Name' })).toBeInTheDocument()
  },
})

function Validated() {
  const [name, setName] = useState('daily brief')
  const error = /\s/.test(name) ? 'Use dashes instead of spaces.' : undefined
  return (
    <Field invalid={!!error}>
      <FieldLabel>Name</FieldLabel>
      <Input value={name} onValueChange={setName} />
      <FieldError match>{error}</FieldError>
    </Field>
  )
}

export const Invalid = meta.story({
  render: () => <Validated />,
  play: async ({ canvas, userEvent }) => {
    const input = canvas.getByRole('textbox', { name: 'Name' })
    await expect(input).toHaveAttribute('aria-invalid', 'true')
    await expect(canvas.getByText('Use dashes instead of spaces.')).toBeVisible()
    await userEvent.clear(input)
    await userEvent.type(input, 'daily-brief')
    await expect(input).not.toHaveAttribute('aria-invalid', 'true')
    // Focus depends on whether the test browser's window is focused; blur so the screenshot doesn't.
    input.blur()
  },
})

export const Group = meta.story({
  render: () => (
    <FieldGroup label="Access">
      <SegmentedControl aria-label="Access" defaultValue="write">
        <SegmentedControlItem value="write">Write</SegmentedControlItem>
        <SegmentedControlItem value="read">Read only</SegmentedControlItem>
      </SegmentedControl>
    </FieldGroup>
  ),
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('group', { name: 'Access' })).toBeInTheDocument()
  },
})
