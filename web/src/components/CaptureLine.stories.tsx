import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { expect } from 'storybook/test'

import preview from '../../.storybook/preview'
import { clearDraft, writeDraft } from '../lib/drafts'
import '../styles/ledger.css'
import { CaptureLine } from './CaptureLine'
import { ToastProvider } from './Toast'

/** The Today page's composer bar, with what it needs from the app around it. */
function TodayComposer() {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <CaptureLine label="Capture a note, or [] task  ! flag  #label  fri…" />
      </ToastProvider>
    </QueryClientProvider>
  )
}

const middle = (el: Element) => {
  const b = el.getBoundingClientRect()
  return b.top + b.height / 2
}

/** The middle of the input's first line, where the trailing controls belong. */
const firstLineMiddle = (input: HTMLElement) =>
  input.getBoundingClientRect().top + parseFloat(getComputedStyle(input).lineHeight) / 2

const meta = preview.meta({
  component: TodayComposer,
  beforeEach: () => {
    clearDraft('capture')
    return () => clearDraft('capture')
  },
})

/** Nothing typed: the attach button and the N shortcut, both on the first line of text. */
export const Empty = meta.story({
  play: async ({ canvas }) => {
    const line = firstLineMiddle(canvas.getByRole('textbox'))
    const icon = canvas.getByRole('button', { name: 'Attach image' }).querySelector('svg')!
    await expect(Math.abs(middle(icon) - line)).toBeLessThan(0.75)
    await expect(Math.abs(middle(canvas.getByText('N')) - line)).toBeLessThan(0.75)
  },
})

/** A draft in progress: Save takes the shortcut's place, on the same line. */
export const WithDraft = meta.story({
  beforeEach: () => writeDraft('capture', 'Call Lena about the export flow'),
  play: async ({ canvas }) => {
    const line = firstLineMiddle(canvas.getByRole('textbox'))
    const save = canvas.getByRole('button', { name: /Save/ })
    await expect(save).toBeEnabled()
    await expect(canvas.queryByText('N')).toBeNull()
    await expect(Math.abs(middle(save) - line)).toBeLessThan(0.75)
  },
})
