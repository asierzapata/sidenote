import { expect, fn } from 'storybook/test'
import preview from '../../../../.storybook/preview'
import { Button } from '../../primitives/Button/Button'
import { EmptyState } from './EmptyState'

const meta = preview.meta({
  component: EmptyState,
  args: { children: 'No labels yet. Labels appear here once an entry carries one.' },
})

export const DescriptionOnly = meta.story({})

export const WithTitle = meta.story({
  args: {
    title: 'Nothing deleted',
    children: 'Deleted entries are kept here for good, so you can always bring one back.',
  },
})

const reset = fn()

export const WithAction = meta.story({
  args: {
    title: 'No archive rows match',
    children: 'Broaden your query or reset active filters.',
    action: (
      <Button size="sm" onClick={reset}>
        Reset filters
      </Button>
    ),
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Reset filters' }))
    await expect(reset).toHaveBeenCalledOnce()
  },
})
