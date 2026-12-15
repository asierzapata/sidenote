import { expect } from 'storybook/test'
import preview from '../../../../.storybook/preview'
import { Input, Textarea } from './Input'

const meta = preview.meta({ component: Input, decorators: [(Story) => <div style={{ maxWidth: 320 }}><Story /></div>] })

export const Default = meta.story({ args: { 'aria-label': 'Description', placeholder: 'Watches checkout latency' } })

export const Large = meta.story({ args: { 'aria-label': 'Owner key', size: 'lg', type: 'password', placeholder: 'sn_…' } })

export const Typing = meta.story({
  args: { 'aria-label': 'Name' },
  play: async ({ canvas, userEvent }) => {
    const input = canvas.getByRole('textbox', { name: 'Name' })
    await userEvent.type(input, 'prod-monitor')
    await expect(input).toHaveValue('prod-monitor')
    // Focus depends on whether the test browser's window is focused; blur so the screenshot doesn't.
    input.blur()
  },
})

export const Multiline = meta.story({
  render: () => <Textarea aria-label="Why, and what else" defaultValue={'Two lines of context\nthat grow the box.'} />,
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('textbox', { name: 'Why, and what else' })).toHaveAttribute('data-multiline')
  },
})
