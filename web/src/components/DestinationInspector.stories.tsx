import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from '@tanstack/react-router'
import type { ComponentProps } from 'react'
import { expect, fireEvent, fn } from 'storybook/test'

import preview from '../../.storybook/preview'
import '../styles/agents.css'
import type { Delivery, Destination } from '../lib/api'
import { DestinationInspector } from './DestinationInspector'

const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString()

const PRINTER: Destination = {
  id: 1,
  channel: 'printer',
  name: 'Kitchen printer',
  enabled: true,
  status: 'working',
  problem: null,
  filters: [{ min_level: 'none', label: 'morning' }],
  user_agent: null,
  endpoint: null,
  address: 'http://studio.example.ts.net:4180',
  has_token: true,
  // Fixed, because it shows as a date and time, not as an age.
  created_at: '2026-03-04T09:00:00.000Z',
  last_ok_at: hoursAgo(2),
}

const delivery = (id: number, title: string, rest: Partial<Delivery>): Delivery => ({
  id,
  entry_id: id,
  title,
  state: 'sent',
  attempts: 1,
  next_attempt_at: null,
  error: null,
  created_at: hoursAgo(2),
  finished_at: hoursAgo(2),
  ...rest,
})

// Its deliveries link to entries, so it renders under a one-route memory router.
function InRouter(props: ComponentProps<typeof DestinationInspector>) {
  const router = createRouter({
    routeTree: createRootRoute({ component: () => <DestinationInspector {...props} /> }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  return <RouterProvider router={router} />
}

const meta = preview.meta({
  component: InRouter,
  args: { destination: PRINTER, labels: ['morning'], busy: false, deliveries: [], onSave: fn(), onCheck: fn(), onRemove: fn() },
  decorators: [(Story) => <div style={{ maxWidth: 400 }}><Story /></div>],
})

export const Printer = meta.story({
  args: {
    destination: PRINTER,
    result: { ok: true, message: 'Connected. The printer is ready.' },
    deliveries: [
      delivery(3, 'Three meetings, and the export PR is waiting', { state: 'waiting', finished_at: null, error: "Couldn't reach the printer's computer. It may be off or offline." }),
      delivery(2, 'Quiet morning; prepare the 15:00 with Lena', {}),
      delivery(1, 'Two PRs to review', { state: 'dropped', error: 'Not sent in time.' }),
    ],
  },
  play: async ({ args, canvas }) => {
    // fireEvent, because userEvent scrolls to what it clicks and the screenshot would move with it.
    await expect(await canvas.findByRole('status')).toHaveTextContent('Connected. The printer is ready.')
    await fireEvent.click(canvas.getByRole('button', { name: 'Check connection' }))
    await expect(args.onCheck).toHaveBeenLastCalledWith('check')
    await fireEvent.click(canvas.getByRole('button', { name: 'Print a test' }))
    await expect(args.onCheck).toHaveBeenLastCalledWith('test')
    await fireEvent.click(canvas.getByRole('switch', { name: 'Send to Kitchen printer' }))
    await expect(args.onSave).toHaveBeenCalledWith({ enabled: false })
    await fireEvent.click(canvas.getByRole('button', { name: 'Remove printer' }))
    await expect(args.onRemove).toHaveBeenCalled()
  },
})

export const NeedsYou = meta.story({
  args: { destination: { ...PRINTER, status: 'needs_you', problem: 'The printer refused the token. Enter a new one in Connections.' } },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('Needs you')).toBeVisible()
  },
})

export const Device = meta.story({
  args: {
    thisDevice: true,
    destination: {
      ...PRINTER,
      channel: 'push',
      name: '',
      user_agent: 'Mac Safari',
      address: null,
      has_token: false,
      filters: [{ min_level: 'urgent', label: null }, { min_level: 'normal', label: 'work' }],
    },
  },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('What needs me with #work')).toBeVisible()
    await expect(canvas.queryByRole('button', { name: 'Check connection' })).toBeNull()
  },
})

export const Loading = meta.story({ args: { deliveries: undefined, checking: 'check' } })
