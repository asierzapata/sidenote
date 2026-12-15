import { expect, fn } from 'storybook/test'
import preview from '../../../../.storybook/preview'
import { EdgeOutline } from './EdgeOutline'

const headings = [
  { id: 'day', label: 'The day in one line' },
  { id: 'attention', label: "Yesterday's attention" },
  { id: 'priorities', label: 'Top 3 priorities' },
  { id: 'replies', label: 'Drafted replies' },
]

const onSelect = fn()

const meta = preview.meta({
  component: EdgeOutline,
  args: { 'aria-label': 'On this page', items: headings, activeId: 'day', onSelect },
  // The outline sits absolutely in its pane, so the story gives it one.
  decorators: [
    (Story) => (
      <div style={{ position: 'relative', height: 320, background: 'var(--color-surface)' }}>
        <Story />
      </div>
    ),
  ],
})

export const Headings = meta.story({})

export const ActiveFurtherDown = meta.story({ args: { activeId: 'priorities' } })

export const WithTrailingItems = meta.story({
  args: {
    items: [
      ...headings,
      { id: 'notes', label: 'Your notes', trailing: true },
      { id: 'history', label: 'History', trailing: true },
    ],
    activeId: 'notes',
  },
})

export const NothingActive = meta.story({ args: { activeId: null } })

export const SelectsAHeading = meta.story({
  play: async ({ canvas, userEvent }) => {
    const target = canvas.getByRole('button', { name: 'Drafted replies' })
    await userEvent.click(target)
    await expect(onSelect).toHaveBeenCalledWith('replies')
    await expect(canvas.getByRole('button', { name: 'The day in one line' })).toHaveAttribute('aria-current', 'location')
  },
})
