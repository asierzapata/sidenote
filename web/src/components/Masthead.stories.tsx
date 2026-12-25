import { expect, fn } from 'storybook/test'

import preview from '../../.storybook/preview'
import { AgentsIcon, AttentionIcon, Calendar, CompassIcon, Desk } from '../design-system/icons/Icons'
import '../styles/ledger.css'
import { Logo } from './Logo'
import { Masthead, type NavItem } from './Masthead'

/** The masthead only shows on a desktop; under Vitest the page is phone-sized by default. */
async function desktop(width = 1280) {
  if (!('__vitest_browser__' in globalThis)) return
  const { page } = await import('vitest/browser')
  await page.viewport(width, 720)
}

const items: NavItem[] = [
  { id: '/', label: 'Today', icon: <Desk size={15} />, dot: 'urgent', dotLabel: 'Something urgent is waiting', render: <a href="#today" /> },
  { id: '/days', label: 'Days', icon: <Calendar size={15} />, render: <a href="#days" /> },
  { id: '/context', label: 'Context', icon: <CompassIcon size={15} />, render: <a href="#context" /> },
  { id: '/agents', label: 'Connections', icon: <AgentsIcon size={15} />, dot: 'needs', dotLabel: '1 missed a run', render: <a href="#agents" /> },
  { id: '/attention', label: 'Attention', icon: <AttentionIcon size={15} />, render: <a href="#attention" /> },
]

const meta = preview.meta({
  component: Masthead,
  decorators: [(Story) => <div style={{ margin: 'calc(-1 * var(--space-24))', background: 'var(--color-surface)' }}><Story /></div>],
  args: {
    items,
    value: '/days',
    home: (
      <a href="#today" className="lg-logo" aria-label="Sidenote, back to Today">
        <Logo />
      </a>
    ),
    onSearch: fn(),
    onPreferences: fn(),
  },
  beforeEach: async () => {
    await desktop()
  },
})

/** A section is open: its tab carries the plate, and the logo, search and Preferences frame it. */
export const SectionSelected = meta.story({
  play: async ({ canvas, args, userEvent }) => {
    await expect(canvas.getByRole('tab', { name: 'Days' })).toHaveAttribute('aria-selected', 'true')
    await expect(canvas.getByText('Attention')).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Jump or search archive' }))
    await expect(args.onSearch).toHaveBeenCalledOnce()
    await userEvent.click(canvas.getByRole('button', { name: 'Open preferences' }))
    await expect(args.onPreferences).toHaveBeenCalledOnce()
    // The screenshot shouldn't depend on whether the window has focus.
    ;(document.activeElement as HTMLElement | null)?.blur()
  },
})

/** On a page that belongs to no section (an entry, Search) no tab is selected. */
export const NoSection = meta.story({
  args: { value: null },
  play: async ({ canvas }) => {
    for (const tab of canvas.getAllByRole('tab')) await expect(tab).toHaveAttribute('aria-selected', 'false')
  },
})

/** Holding ⌘: each tab's icon turns into its shortcut, in place. */
export const KeyHints = meta.story({
  args: { keyHints: true },
  play: async ({ canvas }) => {
    await expect(canvas.getByText('⌘3')).toBeVisible()
  },
})

/** In a narrow window the sections keep their icons and drop their names. */
export const NarrowWindow = meta.story({
  beforeEach: async () => {
    await desktop(860)
  },
  decorators: [(Story) => <div style={{ width: 700 }}><Story /></div>],
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('tab', { name: 'Context' })).toBeVisible()
    await expect(canvas.getByText('Context')).not.toBeVisible()
  },
})
