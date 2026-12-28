import { expect, fn, screen, waitFor } from 'storybook/test'

import preview from '../../.storybook/preview'
import { LaterMenu } from './LaterMenu'

const meta = preview.meta({
  component: LaterMenu,
  args: { title: 'Decide on the flaky planner tests', onLater: fn() },
  parameters: { screenshot: 'page' },
})

/** At rest beside a task an agent keeps up to date. */
export const Closed = meta.story()

/** Its one action. */
export const Open = meta.story({
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Actions for Decide on the flaky planner tests' }))
    const item = await screen.findByRole('menuitem', { name: 'Later' })
    await waitFor(() => expect(item).toBeVisible())
  },
})

/** Choosing it puts the task aside. */
export const PicksLater = meta.story({
  play: async ({ canvas, args, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Actions for Decide on the flaky planner tests' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Later' }))
    await expect(args.onLater).toHaveBeenCalledOnce()
  },
})
