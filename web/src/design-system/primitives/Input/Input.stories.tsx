import { expect } from 'storybook/test'
import preview from '../../../../.storybook/preview'
import { Input, Textarea } from './Input'

const meta = preview.meta({ component: Input, decorators: [(Story) => <div style={{ maxWidth: 320 }}><Story /></div>] })

export const Default = meta.story({ args: { 'aria-label': 'Description', placeholder: 'Watches checkout latency' } })

/** A search-like single line is a full pill. */
export const Pill = meta.story({ args: { 'aria-label': 'Search', shape: 'pill', type: 'search', placeholder: 'Search entries' } })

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

/** The field that names the thing, like a title, reads at body size. */
export const MultilineLarge = meta.story({
  render: () => <Textarea size="lg" rows={1} aria-label="In a line" defaultValue="Fabric reviews are a favour to Diana" />,
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('textbox', { name: 'In a line' })).toHaveAttribute('data-size', 'lg')
  },
})

/** Date and time digits line up as they change. */
export const DateField = meta.story({
  args: { 'aria-label': 'Due', type: 'date', defaultValue: '2026-12-17' },
})
