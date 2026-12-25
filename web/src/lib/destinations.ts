import type { Delivery, Destination, DestinationFilter, Level } from './api'
import { ago } from './format'

export const STATUS_LABEL: Record<Destination['status'], string> = {
  working: 'Working',
  retrying: 'Retrying',
  needs_you: 'Needs you',
  off: 'Off',
}

export const LEVEL_OPTIONS: { value: Level; label: string }[] = [
  { value: 'none', label: 'Everything' },
  { value: 'normal', label: 'What needs me' },
  { value: 'urgent', label: 'Urgent only' },
]

const DELIVERY_LABEL: Record<Delivery['state'], string> = {
  waiting: 'Waiting',
  sending: 'Sending',
  sent: 'Sent',
  failed: 'Failed',
  dropped: 'Not sent',
}

export const destinationName = (d: Destination) => d.name || d.user_agent || (d.channel === 'push' ? 'Unnamed device' : 'Printer')

export const channelLabel = (d: Destination) => (d.channel === 'push' ? 'Notifications' : 'Ticket printer')

/** "Everything with #morning", "Urgent only". */
export const filterLabel = (f: DestinationFilter) => {
  const level = LEVEL_OPTIONS.find((o) => o.value === f.min_level)!.label
  return f.label ? `${level} with #${f.label}` : level
}

/** "Sent 5 min ago", or why it wasn't. */
export function deliveryStatus(v: Delivery): string {
  if (v.state === 'waiting' && v.attempts === 0) return 'Waiting'
  if (v.state === 'waiting') return 'Trying again'
  return v.finished_at ? `${DELIVERY_LABEL[v.state]} ${ago(v.finished_at)}` : DELIVERY_LABEL[v.state]
}
