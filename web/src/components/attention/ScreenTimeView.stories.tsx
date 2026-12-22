import { expect } from 'storybook/test'

import preview from '../../../.storybook/preview'
import type { ApiScreenTime } from '../../lib/activity'
import { ScreenTimeView } from './ScreenTimeView'

const sample: ApiScreenTime = {
  from: '2026-12-09T00:00:00.000Z',
  to: '2026-12-09T23:59:59.000Z',
  spans: [
    {
      id: 'st:1',
      device: 'mac',
      device_model: 'Mac15,6',
      kind: 'app',
      target: 'com.superlogical.rex',
      category: 'terminal',
      start: '2026-12-09T09:05:00.000Z',
      end: '2026-12-09T09:28:00.000Z',
      seconds: 1380,
    },
    {
      id: 'st:2',
      device: 'mac',
      device_model: 'Mac15,6',
      kind: 'app',
      target: 'com.apple.Safari',
      category: 'browser',
      start: '2026-12-09T09:30:00.000Z',
      end: '2026-12-09T09:50:00.000Z',
      seconds: 1200,
    },
    {
      id: 'st:3',
      device: 'mac',
      device_model: 'Mac15,6',
      kind: 'web',
      target: 'github.com',
      category: 'browser',
      start: '2026-12-09T09:30:00.000Z',
      end: '2026-12-09T09:44:00.000Z',
      seconds: 840,
    },
    {
      id: 'st:4',
      device: 'iphone',
      device_model: 'iPhone16,2',
      kind: 'app',
      target: 'com.apple.MobileSMS',
      category: 'comms',
      start: '2026-12-09T09:45:00.000Z',
      end: '2026-12-09T09:57:00.000Z',
      seconds: 720,
    },
    {
      id: 'st:5',
      device: 'ipad',
      device_model: 'iPad14,3',
      kind: 'web',
      target: 'docs.rs',
      category: 'browser',
      start: '2026-12-09T11:00:00.000Z',
      end: '2026-12-09T11:20:00.000Z',
      seconds: 1200,
    },
  ],
  summary: {
    total_seconds: 3300,
    by_device: [
      { device: 'mac', seconds: 2580 },
      { device: 'iphone', seconds: 720 },
    ],
    by_target: [],
  },
}

const meta = preview.meta({
  component: ScreenTimeView,
  decorators: [(Story) => <div style={{ maxWidth: 960, padding: 16 }}><Story /></div>],
})

/** Mac, iPhone and iPad app and website activity grouped into calendar blocks. */
export const Populated = meta.story({
  args: { data: sample },
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getByText('github.com')).toBeVisible()
    await expect(canvas.getAllByText('docs.rs').length).toBeGreaterThanOrEqual(1)
    await userEvent.click(canvas.getByRole('radio', { name: 'iPhone' }))
    await expect(canvas.queryByText('github.com')).not.toBeInTheDocument()
    await userEvent.click(canvas.getByRole('radio', { name: 'All' }))
    ;(document.activeElement as HTMLElement | null)?.blur()
  },
})

/** Before Full Disk Access is granted or on a day with no Screen Time spans. */
export const Empty = meta.story({
  args: {
    data: {
      from: '2026-12-09T00:00:00.000Z',
      to: '2026-12-09T23:59:59.000Z',
      spans: [],
      summary: { total_seconds: 0, by_device: [], by_target: [] },
    },
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText('No Screen Time for this day')).toBeVisible()
  },
})
