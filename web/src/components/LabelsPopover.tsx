import { Command, CommandInput, CommandItem, CommandItemIcon, CommandList } from '@ui-sdk/react/command'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '../design-system/primitives/Popover/Popover'
import { useMemo, useState, type ReactNode } from 'react'

import { useLabels } from '../lib/queries'
import { Check, Hash, Plus } from '../design-system/icons/Icons'

/** What the server accepts as a label: `#Work` and `work` are the same. */
export const slug = (raw: string) => raw.trim().replace(/^#+/, '').toLowerCase()
const isSlug = (s: string) => /^[a-z0-9_-]{1,32}$/.test(s)

export function LabelsPopover({
  title,
  value,
  onChange,
  triggerClassName,
  open: controlledOpen,
  onOpenChange,
  children,
}: {
  title: string
  value: string[]
  onChange: (labels: string[]) => void
  triggerClassName: string
  open?: boolean
  onOpenChange?: (open: boolean) => void
  children: ReactNode
}) {
  const [internalOpen, setInternalOpen] = useState(false)
  const open = controlledOpen ?? internalOpen
  const setOpen = (next: boolean) => {
    setInternalOpen(next)
    onOpenChange?.(next)
  }
  const [typed, setTyped] = useState('')
  const { data: all = [] } = useLabels()

  const q = slug(typed)
  const names = useMemo(() => {
    const known = new Set([...value, ...all.map((l) => l.name)])
    return [...known].filter((n) => !q || n.includes(q)).sort((a, b) => {
      const on = Number(value.includes(b)) - Number(value.includes(a))
      return on || a.localeCompare(b)
    })
  }, [all, value, q])
  const canCreate = isSlug(q) && !names.includes(q)

  const toggle = (name: string) => {
    onChange(value.includes(name) ? value.filter((l) => l !== name) : [...value, name].sort())
    setTyped('')
  }

  return (
    <Popover open={open} onOpenChange={(next) => { setOpen(next); if (!next) setTyped('') }} presentation="auto">
      <PopoverTrigger className={triggerClassName} aria-label={`Labels for ${title}`}>
        {children}
      </PopoverTrigger>
      <PopoverContent side="bottom" align="start" sideOffset={6} className="snooze-popover">
        <PopoverTitle className="visually-hidden">Labels for {title}</PopoverTitle>
        <Command filter={false} autoHighlight loop query={typed} onQueryChange={setTyped} onAction={(v) => toggle(v)}>
          <div className="snooze-menu-search">
            <CommandInput aria-label="Find or create a label" className="snooze-typed" placeholder="Find or create a label…" />
          </div>
          <CommandList className="snooze-menu-list">
            {canCreate && (
              <CommandItem value={q} className="menu-item">
                <CommandItemIcon>
                  <Plus size={13} />
                </CommandItemIcon>
                <span className="menu-item-label">Create #{q}</span>
              </CommandItem>
            )}
            {names.map((name) => {
              const on = value.includes(name)
              return (
                <CommandItem key={name} value={name} className="menu-item" data-checked={on || undefined}>
                  <CommandItemIcon>{on ? <Check size={13} /> : <Hash size={13} />}</CommandItemIcon>
                  <span className="menu-item-label">{name}</span>
                  {on && <span className="menu-item-meta">on</span>}
                </CommandItem>
              )
            })}
            {!canCreate && names.length === 0 && (
              <p className="menu-empty">Labels are a-z, 0-9, - and _.</p>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
