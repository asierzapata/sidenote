import { expect, fn } from 'storybook/test'

import preview from '../../.storybook/preview'
import type { Destination } from '../lib/api'
import { DestinationForm } from './DestinationForm'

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
  created_at: '2026-12-01T08:00:00.000Z',
  last_ok_at: null,
}

const meta = preview.meta({
  component: DestinationForm,
  args: { labels: ['morning', 'work'], busy: false, onSave: fn() },
  decorators: [(Story) => <div style={{ maxWidth: 360 }}><Story /></div>],
})

export const NewPrinter = meta.story({
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByRole('button', { name: 'Add printer' })).toBeDisabled()
    await userEvent.type(canvas.getByLabelText('Name'), 'Desk')
    await userEvent.type(canvas.getByLabelText('Address'), 'http://studio.example.ts.net:4180')
    await userEvent.type(canvas.getByLabelText('Token'), 'example')
    await userEvent.type(canvas.getByLabelText('Only with this label'), '#Dinner')
    await expect(canvas.getByText('Nothing carries #dinner yet.')).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Add printer' }))
    await expect(args.onSave).toHaveBeenCalledWith({
      name: 'Desk',
      address: 'http://studio.example.ts.net:4180',
      token: 'example',
      filters: [{ min_level: 'urgent', label: 'dinner' }],
    })
  },
})

export const EditPrinter = meta.story({
  args: { destination: PRINTER },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.queryByRole('button', { name: 'Save changes' })).toBeNull()
    await userEvent.type(canvas.getByLabelText('Address'), '1')
    await expect(canvas.getByText('Enter the token again, because the address changed.')).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Save changes' })).toBeDisabled()
    await userEvent.click(canvas.getByRole('button', { name: 'Reset' }))
    await userEvent.clear(canvas.getByLabelText('Only with this label'))
    await userEvent.click(canvas.getByRole('button', { name: 'Save changes' }))
    await expect(args.onSave).toHaveBeenCalledWith({ filters: [{ min_level: 'none', label: null }] })
  },
})

export const Device = meta.story({
  args: {
    destination: {
      ...PRINTER,
      channel: 'push',
      name: '',
      user_agent: 'iPhone',
      address: null,
      has_token: false,
      filters: [{ min_level: 'urgent', label: null }],
    },
  },
  play: async ({ canvas }) => {
    await expect(canvas.queryByLabelText('Token')).toBeNull()
  },
})

export const Refused = meta.story({
  args: { destination: PRINTER, error: 'address must be like http://printer.example:4180' },
})
