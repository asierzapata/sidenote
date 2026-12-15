import { expect, fn, screen, waitFor } from 'storybook/test'

import preview from '../../.storybook/preview'
import '../styles/ledger.css'
import { LabelFilterMenu } from './LabelFilterMenu'

const labels = [
  { name: 'work', count: 214 },
  { name: 'deploys', count: 61 },
  { name: 'checkout', count: 18 },
  { name: 'home', count: 42 },
]

/** The menu sits in a page header's actions on a desktop. */
async function desktop() {
  if (!('__vitest_browser__' in globalThis)) return
  const { page } = await import('vitest/browser')
  await page.viewport(1280, 720)
}

const meta = preview.meta({
  component: LabelFilterMenu,
  args: { labels, onChange: fn(), manage: false },
  beforeEach: async () => {
    await desktop()
  },
})

/** No filter: the button says so. Picking a label passes it on. */
export const AllLabels = meta.story({
  play: async ({ canvas, args, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Label filter: all labels' }))
    await userEvent.click(await screen.findByRole('radio', { name: /deploys/ }))
    await expect(args.onChange).toHaveBeenCalledWith('deploys')
  },
})

/** A label is active: the button turns solid and names it. Choosing All entries clears it. */
export const LabelActive = meta.story({
  args: { value: 'checkout' },
  play: async ({ canvas, args, userEvent }) => {
    await expect(canvas.getByText('checkout')).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Label filter: #checkout' }))
    await userEvent.click(await screen.findByRole('radio', { name: 'All entries' }))
    await expect(args.onChange).toHaveBeenCalledWith(undefined)
  },
})

/** The open list, with each label's count. */
export const Open = meta.story({
  parameters: { screenshot: 'page' },
  args: { value: 'work' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Label filter: #work' }))
    const count = await screen.findByText('214')
    await waitFor(() => expect(count).toBeVisible())
  },
})

/** With no labels yet there is nothing to filter by, so nothing shows. */
export const NoLabels = meta.story({
  args: { labels: [] },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelector('button')).toBeNull()
  },
})
