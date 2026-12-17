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
import { useMemo, useState } from 'react'

import { localDay } from '../lib/format'
import { useDayHours } from '../lib/queries'
import { parseSnooze, presets, type Preset } from '../lib/snooze'
import { Calendar, Clock } from '../design-system/icons/Icons'

export function SnoozePopover({
  entryTitle,
  onPick,
  open,
  onOpenChange,
  align = 'start',
  size = 'sm',
  instant = false,
}: {
  entryTitle: string
  onPick: (until: Date) => void
  open?: boolean
  onOpenChange?: (open: boolean) => void
  align?: 'start' | 'end'
  size?: 'sm' | 'md'
  /** Opened from the keyboard: skip the enter/exit animation. */
  instant?: boolean
}) {
  const [internalOpen, setInternalOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const [picking, setPicking] = useState(false)
  const [custom, setCustom] = useState('')

  const isOpen = open ?? internalOpen
  const setOpen = (next: boolean) => {
    if (onOpenChange) onOpenChange(next)
    else setInternalOpen(next)
    if (!next) {
      setTyped('')
      setPicking(false)
      setCustom('')
    }
  }

  const hours = useDayHours()
  const options = useMemo<Preset[]>(() => {
    const base = presets(new Date(), hours)
    const match = parseSnooze(typed, new Date(), hours.morning_hour)
    if (match) return [match, ...base]
    if (!typed.trim()) return base
    const q = typed.trim().toLowerCase()
    const filtered = base.filter((p) => p.label.toLowerCase().includes(q) || p.when.toLowerCase().includes(q))
    return filtered.length ? filtered : base
  }, [typed, hours])

  const minimum = `${localDay(new Date())}T00:00`
  const customDate = custom ? new Date(custom) : null
  const customOk = !!(customDate && customDate.getTime() > Date.now())

  return (
    <Popover open={isOpen} onOpenChange={setOpen} presentation="auto">
      <PopoverTrigger
        render={<Button size={size === 'sm' ? 'sm' : 'md'} touch />}
        aria-label={`Snooze ${entryTitle}`}
      >
        <Clock size={size === 'sm' ? 12 : 13} />
        <span>Snooze</span>
      </PopoverTrigger>
      <PopoverContent
        side="bottom"
        align={align}
        sideOffset={6}
        className="snooze-popover"
        data-instant={instant || undefined}
      >
        <PopoverTitle className="visually-hidden">Snooze {entryTitle}</PopoverTitle>
        <Command
          filter={false}
          autoHighlight
          loop
          query={typed}
          onQueryChange={setTyped}
          onAction={(value) => {
            if (value === '__custom__') {
              setPicking(true)
              return
            }
            const chosen = options.find((o) => `${o.label}-${o.when}` === value)
            if (chosen) {
              onPick(chosen.until)
              setOpen(false)
            }
          }}
        >
          <div className="snooze-menu-search">
            <CommandInput
              aria-label="Snooze until"
              className="snooze-typed"
              placeholder="Try: 2h, 6pm, tomorrow 9am, fri…"
            />
          </div>
          <CommandList className="snooze-menu-list">
            {options.map((p) => {
              const id = `${p.label}-${p.when}`
              return (
                <CommandItem key={id} value={id} className="menu-item">
                  <CommandItemIcon>
                    <Clock size={13} />
                  </CommandItemIcon>
                  <span className="menu-item-label">{p.label}</span>
                  <span className="menu-item-meta">{p.when}</span>
                </CommandItem>
              )
            })}
            {!picking && (
              <CommandItem value="__custom__" className="menu-item menu-item-quiet snooze-custom-trigger">
                <CommandItemIcon>
                  <Calendar size={13} />
                </CommandItemIcon>
                <span className="menu-item-label">Pick a date and time…</span>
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
                if (customOk && customDate) {
                  onPick(customDate)
                  setOpen(false)
                }
              }}
            >
              <Field className="snooze-pick-field">
                <FieldLabel className="visually-hidden">Custom snooze date and time</FieldLabel>
                <Input
                  shape="pill"
                  type="datetime-local"
                  min={minimum}
                  value={custom}
                  onValueChange={setCustom}
                />
              </Field>
              <Button type="submit" variant="primary" size="sm" disabled={!customOk}>
                Set
              </Button>
            </form>
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}
