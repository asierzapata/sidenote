import { expect, fn } from 'storybook/test'

import preview from '../../.storybook/preview'
import { AgentsIcon, AttentionIcon, Calendar, CompassIcon, Desk } from '../design-system/icons/Icons'
import type { NavItem } from './Masthead'
import { TabBar } from './TabBar'

/** The tab bar only shows on a phone. */
async function phone(width = 390) {
  if (!('__vitest_browser__' in globalThis)) return
  const { page } = await import('vitest/browser')
  await page.viewport(width, 844)
}

const items: NavItem[] = [
  { id: '/', label: 'Today', icon: <Desk size={15} />, dot: 'urgent', dotLabel: 'Something urgent is waiting', render: <a href="#today" /> },
  { id: '/days', label: 'Days', icon: <Calendar size={15} />, render: <a href="#days" /> },
  { id: '/context', label: 'Context', icon: <CompassIcon size={15} />, render: <a href="#context" /> },
  { id: '/agents', label: 'Connections', shortLabel: 'Connect', icon: <AgentsIcon size={15} />, render: <a href="#agents" /> },
  { id: '/attention', label: 'Attention', icon: <AttentionIcon size={15} />, render: <a href="#attention" /> },
]

const meta = preview.meta({
  component: TabBar,
  parameters: { screenshot: 'page' },
  args: { items, active: 1, onSelect: fn(), onCapture: fn() },
  beforeEach: async () => {
    await phone()
  },
})

/** A section is open: its column is tinted, with the label under each icon. */
export const SectionOpen = meta.story({
  play: async ({ canvas, args, userEvent }) => {
    await expect(canvas.getByRole('link', { name: 'Days' })).toHaveAttribute('aria-current', 'page')
    await expect(canvas.getByText('Attention')).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Write something down' }))
    await expect(args.onCapture).toHaveBeenCalledOnce()
    // The screenshot shouldn't depend on whether the window has focus.
    ;(document.activeElement as HTMLElement | null)?.blur()
  },
})

/** On a page that belongs to no section the pill hides. */
export const NoSection = meta.story({
  args: { active: -1 },
  play: async ({ canvas }) => {
    for (const link of canvas.getAllByRole('link')) await expect(link).not.toHaveAttribute('aria-current')
  },
})

/** A very narrow phone keeps the icons and drops the labels. */
export const NarrowPhone = meta.story({
  beforeEach: async () => {
    await phone(320)
  },
  decorators: [(Story) => <div style={{ width: 300 }}><Story /></div>],
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('link', { name: 'Context' })).toBeVisible()
  },
})

/** Dragging across the bar scrubs the sections and opens the one it lands on, not the tab
 * under the finger at release as a tap. */
export const DragToScrub = meta.story({
  play: async ({ canvasElement, args }) => {
    const bar = canvasElement.ownerDocument.querySelector<HTMLElement>('.tabbar')!
    const days = canvasElement.ownerDocument.querySelector<HTMLElement>('[href="#days"]')!.getBoundingClientRect()
    const attention = canvasElement.ownerDocument.querySelector<HTMLElement>('[href="#attention"]')!.getBoundingClientRect()
    const y = days.top + days.height / 2
    const at = (x: number) => ({ pointerId: 1, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, isPrimary: true })
    bar.dispatchEvent(new PointerEvent('pointerdown', at(days.left + days.width / 2)))
    // Several small steps, slowly, so the release carries little speed.
    const from = days.left + days.width / 2
    const to = attention.left + attention.width / 2
    for (let i = 1; i <= 12; i++) {
      bar.dispatchEvent(new PointerEvent('pointermove', at(from + ((to - from) * i) / 12)))
      await new Promise((r) => setTimeout(r, 30))
    }
    await new Promise((r) => setTimeout(r, 150))
    bar.dispatchEvent(new PointerEvent('pointerup', at(to)))
    await expect(args.onSelect).toHaveBeenCalledWith(4)
  },
})
