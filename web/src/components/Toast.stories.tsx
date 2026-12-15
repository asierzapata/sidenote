import { expect, fn, screen } from 'storybook/test'

import preview from '../../.storybook/preview'
import { Button } from '../design-system/primitives/Button/Button'
import '../styles/ledger.css'
import { ToastProvider, useToast } from './Toast'

/** A button that raises the toast the Today page shows after a dismiss. */
function Raise({ undo }: { undo?: () => void }) {
  const toast = useToast()
  return (
    <Button onClick={() => toast({ message: 'Dismissed. It stays in the feed.', undo, duration: Infinity })}>
      Dismiss
    </Button>
  )
}

function Toasts({ undo }: { undo?: () => void }) {
  return (
    <ToastProvider>
      <Raise undo={undo} />
    </ToastProvider>
  )
}

/** Where the toast lands: bottom right on a desktop, centred on a phone, never on an edge. */
async function expectPlaced(toast: HTMLElement) {
  const b = toast.getBoundingClientRect()
  const left = b.left
  const right = innerWidth - b.right
  await expect(left).toBeGreaterThanOrEqual(16)
  await expect(right).toBeGreaterThanOrEqual(16)
  if (innerWidth > 820) await expect(right).toBe(24)
  else await expect(Math.abs(left - right)).toBeLessThan(1)
}

const meta = preview.meta({
  component: Toasts,
  parameters: { screenshot: 'page' },
})

/** A dismiss with Undo: the toast sits clear of the window's edges. */
export const WithUndo = meta.story({
  args: { undo: fn() },
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Dismiss' }))
    const message = await screen.findByText('Dismissed. It stays in the feed.')
    await expectPlaced(message.closest<HTMLElement>('.toast')!)
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await expect(args.undo).toHaveBeenCalledOnce()
  },
})

/** Just a message. */
export const MessageOnly = meta.story({
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Dismiss' }))
    const message = await screen.findByText('Dismissed. It stays in the feed.')
    await expectPlaced(message.closest<HTMLElement>('.toast')!)
    await expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
  },
})
