import { Button } from '../design-system/primitives/Button/Button'
import {
  Command,
  CommandInput,
  CommandItem,
  CommandItemIcon,
  CommandList,
} from '@ui-sdk/react/command'
import { Field, FieldLabel } from '../design-system/primitives/Field/Field'
import { Input } from '../design-system/primitives/Input/Input'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '../design-system/primitives/Popover/Popover'
import { useMemo, useState, type ReactElement, type ReactNode } from 'react'

import { dayDate, localDay, relativeDay, shortDate } from '../lib/format'
import { Calendar, Clock, Close } from '../design-system/icons/Icons'

interface DueOption {
  label: string
  day: string
}

const WEEKDAYS: Record<string, number> = {
  sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6,
}

function plus(base: Date, days: number) {
  const d = new Date(base)
  d.setDate(d.getDate() + days)
  return localDay(d)
}

export function duePresets(now = new Date()): DueOption[] {
  const monday = ((8 - now.getDay()) % 7) || 7
  const all = [
    { label: 'Today', day: plus(now, 0) },
    { label: 'Tomorrow', day: plus(now, 1) },
    { label: 'Next Monday', day: plus(now, monday) },
    { label: 'In a week', day: plus(now, 7) },
  ]
  // Two names can land on one day: on a Monday, next Monday is in a week.
  return all.filter((o, i) => all.findIndex((p) => p.day === o.day) === i)
}

/** The same words capture understands at the end of a line: today, tomorrow, a weekday, a date. */
export function parseDue(raw: string, now = new Date()): DueOption | null {
  const text = raw.trim().toLowerCase()
  if (!text) return null
  if (text === 'today') return { label: 'Today', day: plus(now, 0) }
  if (text === 'tomorrow' || text === 'tmr') return { label: 'Tomorrow', day: plus(now, 1) }
  const wd = WEEKDAYS[text]
  if (wd !== undefined) {
    const ahead = (wd - now.getDay() + 7) % 7
    const day = plus(now, ahead)
    return { label: relativeDay(dayDate(day), now), day }
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(dayDate(text).getTime())) {
    return { label: relativeDay(dayDate(text), now), day: text }
  }
  return null
}

const laterMatches = (typed: string) => {
  const q = typed.trim().toLowerCase()
  return !!q && 'later'.startsWith(q)
}

export function DuePopover({
  title,
  value,
  onPick,
  onLater,
  triggerClassName,
  triggerRender,
  children,
  align = 'start',
}: {
  title: string
  value: string | null
  onPick: (day: string | null) => void
  /** Offers Later below the dates, for a task that can be put aside. */
  onLater?: () => void
  triggerClassName: string
  triggerRender?: ReactElement
  children: ReactNode
  align?: 'start' | 'end'
}) {
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const [picking, setPicking] = useState(false)
  const [custom, setCustom] = useState('')

  const change = (next: boolean) => {
    setOpen(next)
    if (!next) {
      setTyped('')
      setPicking(false)
      setCustom('')
    }
  }
  const pick = (day: string | null) => {
    if (day !== value) onPick(day)
    change(false)
  }

  const typedLater = !!onLater && laterMatches(typed)
  const showLater = !!onLater && (typedLater || !typed.trim())
  const options = useMemo(() => {
    const base = duePresets()
    const match = parseDue(typed)
    if (match) return [match, ...base.filter((p) => p.day !== match.day)]
    const q = typed.trim().toLowerCase()
    if (!q) return base
    const filtered = base.filter((p) => p.label.toLowerCase().includes(q))
    return filtered.length || typedLater ? filtered : base
  }, [typed, typedLater])

  return (
    <Popover open={open} onOpenChange={change} presentation="auto">
      <PopoverTrigger className={triggerClassName} render={triggerRender} aria-label={`Due date for ${title}`}>
        {children}
      </PopoverTrigger>
      <PopoverContent side="bottom" align={align} sideOffset={6} className="snooze-popover">
        <PopoverTitle className="visually-hidden">Due date for {title}</PopoverTitle>
        <Command
          filter={false}
          autoHighlight
          loop
          query={typed}
          onQueryChange={setTyped}
          onAction={(v) => {
            if (v === '__custom__') return setPicking(true)
            if (v === '__clear__') return pick(null)
            if (v === '__later__') {
              onLater?.()
              return change(false)
            }
            pick(v)
          }}
        >
          <div className="snooze-menu-search">
            <CommandInput aria-label="Due on" className="snooze-typed" placeholder="Try: fri, tomorrow, 2026-12-24…" />
          </div>
          <CommandList className="snooze-menu-list">
            {options.map((o) => (
              <CommandItem key={o.day} value={o.day} className="menu-item">
                <CommandItemIcon>
                  <Calendar size={13} />
                </CommandItemIcon>
                <span className="menu-item-label">{o.label}</span>
                <span className="menu-item-meta">{shortDate(o.day)}</span>
              </CommandItem>
            ))}
            {showLater && (
              <CommandItem value="__later__" className="menu-item menu-item-quiet">
                <CommandItemIcon>
                  <Clock size={13} />
                </CommandItemIcon>
                <span className="menu-item-label">Later</span>
              </CommandItem>
            )}
            {!picking && (
              <CommandItem value="__custom__" className="menu-item menu-item-quiet">
                <CommandItemIcon>
                  <Calendar size={13} />
                </CommandItemIcon>
                <span className="menu-item-label">Pick a date…</span>
              </CommandItem>
            )}
            {value && (
              <CommandItem value="__clear__" className="menu-item menu-item-quiet">
                <CommandItemIcon>
                  <Close size={13} />
                </CommandItemIcon>
                <span className="menu-item-label">No due date</span>
              </CommandItem>
            )}
          </CommandList>
        </Command>
        {picking && (
          <div className="snooze-menu-custom reveal">
            <form
              className="snooze-pick"
              onSubmit={(e) => {
                e.preventDefault()
                if (custom) pick(custom)
              }}
            >
              <Field className="snooze-pick-field">
                <FieldLabel className="visually-hidden">Due date</FieldLabel>
                <Input shape="pill" type="date" value={custom} onValueChange={setCustom} />
              </Field>
              <Button type="submit" variant="primary" size="sm" disabled={!custom}>
                Set
              </Button>
            </form>
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}
