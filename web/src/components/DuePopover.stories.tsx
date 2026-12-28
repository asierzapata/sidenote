import { expect, fn, screen, waitFor } from 'storybook/test'

import preview from '../../.storybook/preview'
import { Button } from '../design-system/primitives/Button/Button'
import { Calendar } from '../design-system/icons/Icons'
import '../styles/ledger.css'
import { DuePopover, duePresets } from './DuePopover'

const RealDate = Date
const WEDNESDAY = new RealDate(2026, 11, 16, 9).getTime()

/** The presets show dates, so the clock stands still. */
function freezeClock() {
  globalThis.Date = class extends RealDate {
    constructor(...args: unknown[]) {
      super(...((args.length ? args : [WEDNESDAY]) as [number]))
    }
    static now() {
      return WEDNESDAY
    }
  } as DateConstructor
  return () => {
    globalThis.Date = RealDate
  }
}

const meta = preview.meta({
  component: DuePopover,
  args: {
    title: 'Read the caching RFC',
    value: '2026-12-18',
    onPick: fn(),
    onLater: fn(),
    triggerClassName: '',
    triggerRender: <Button variant="quiet" iconOnly />,
    children: <Calendar size={13} />,
  },
  parameters: { screenshot: 'page' },
  beforeEach: freezeClock,
})

const trigger = { name: 'Due date for Read the caching RFC' }
const labels = () => screen.getAllByRole('option').map((o) => o.querySelector('.menu-item-label')?.textContent)

/** A task of mine: the dates, then Later, then the quieter choices. */
export const Task = meta.story({
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', trigger))
    await screen.findByRole('option', { name: /Tomorrow/ })
    await expect(labels()).toEqual(['Today', 'Tomorrow', 'Next Monday', 'In a week', 'Later', 'Pick a date…', 'No due date'])
  },
})

/** Something that can't be put aside, like a note: only dates. */
export const WithoutLater = meta.story({
  args: { onLater: undefined, value: null },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', trigger))
    await screen.findByRole('option', { name: /Tomorrow/ })
    await expect(labels()).toEqual(['Today', 'Tomorrow', 'Next Monday', 'In a week', 'Pick a date…'])
  },
})

/** Choosing Later puts the task aside and leaves its date alone. */
export const PicksLater = meta.story({
  play: async ({ canvas, args, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', trigger))
    await userEvent.click(await screen.findByRole('option', { name: 'Later' }))
    await expect(args.onLater).toHaveBeenCalledOnce()
    await expect(args.onPick).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByRole('option')).toBeNull())
  },
})

/** The word works from the keyboard, as it does in capture. */
export const TypesLater = meta.story({
  play: async ({ canvas, args, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', trigger))
    await userEvent.type(await screen.findByRole('combobox', { name: 'Due on' }), 'later{Enter}')
    await expect(args.onLater).toHaveBeenCalledOnce()
    await expect(args.onPick).not.toHaveBeenCalled()
  },
})

/** On a Monday, next Monday and "in a week" are the same day, so it's offered once. */
export const OnAMonday = meta.story({
  play: async () => {
    await expect(duePresets(new RealDate(2026, 11, 14, 9)).map((o) => o.label)).toEqual(['Today', 'Tomorrow', 'Next Monday'])
  },
})
