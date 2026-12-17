import { expect, fn } from 'storybook/test'
import preview from '../../../../.storybook/preview'
import { SegmentedControl, SegmentedControlItem } from './SegmentedControl'

const meta = preview.meta({
  component: SegmentedControl,
  args: {
    'aria-label': 'Show',
    defaultValue: 'all',
    onValueChange: fn(),
    children: [
      <SegmentedControlItem key="all" value="all">All</SegmentedControlItem>,
      <SegmentedControlItem key="asking" value="asking">Needs you</SegmentedControlItem>,
      <SegmentedControlItem key="open" value="open">Open tasks</SegmentedControlItem>,
    ],
  },
})

export const Default = meta.story({
  play: async ({ canvas, userEvent, args }) => {
    await userEvent.click(canvas.getByRole('radio', { name: 'Needs you' }))
    await expect(canvas.getByRole('radio', { name: 'Needs you' })).toBeChecked()
    await expect(args.onValueChange).toHaveBeenCalledWith('asking', expect.anything())
  },
})

export const Keyboard = meta.story({
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('radio', { name: 'All' }))
    await userEvent.keyboard('{ArrowRight}')
    await expect(canvas.getByRole('radio', { name: 'Needs you' })).toBeChecked()
    await expect(canvas.getByRole('radio', { name: 'Needs you' })).toHaveFocus()
  },
})

export const Small = meta.story({ args: { size: 'sm' } })

export const FullWidth = meta.story({
  render: (args) => (
    <div style={{ width: 320, display: 'grid' }}>
      <SegmentedControl {...args} />
    </div>
  ),
})

export const Disabled = meta.story({
  args: { disabled: true },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('radio', { name: 'Needs you' })).toHaveAttribute('aria-disabled', 'true')
  },
})

/** Options of different widths: each item takes its content's width, and a long one is clipped. */
export const Fit = meta.story({
  args: {
    fit: true,
    size: 'sm',
    children: [
      <SegmentedControlItem key="all" value="all">All</SegmentedControlItem>,
      <SegmentedControlItem key="work" value="work">#work</SegmentedControlItem>,
      <SegmentedControlItem key="long" value="long">#a-label-that-is-far-too-long-for-a-chip-to-hold</SegmentedControlItem>,
    ],
  },
})

/** Stacked, for a short list of choices in a popover. */
export const Vertical = meta.story({
  args: { orientation: 'vertical' },
  render: (args) => (
    <div style={{ width: 200 }}>
      <SegmentedControl {...args} />
    </div>
  ),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('radio', { name: 'Open tasks' }))
    await expect(canvas.getByRole('radio', { name: 'Open tasks' })).toBeChecked()
  },
})
