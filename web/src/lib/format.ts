import type { ItemType } from './api'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "3 Dec", "3 Dec 2025" outside this year, and "3 Dec, 08:30" for timestamps (24-hour,
 * local time), following Skyframe's time format. */
export function formatDate(value: string): string {
  const isDay = /^\d{4}-\d{2}-\d{2}$/.test(value)
  const date = isDay ? new Date(`${value}T00:00:00`) : new Date(value)
  if (Number.isNaN(date.getTime())) return value
  const year = date.getFullYear() === new Date().getFullYear() ? '' : ` ${date.getFullYear()}`
  const day = `${date.getDate()} ${MONTHS[date.getMonth()]}${year}`
  if (isDay) return day
  const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
  return `${day}, ${time}`
}

export const TYPE_LABEL: Record<ItemType, string> = {
  brief: 'Brief',
  report: 'Report',
  todo: 'Todo',
  question: 'Question',
}

export function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}
