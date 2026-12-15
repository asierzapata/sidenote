// The label filter on a desktop page header (Today, Days): a button that names the active
// label and opens the list. Phones use MobileLabelFilter's chip strip instead.
// The filter lives in the URL (?label=work); the page passes the value and what to do with it.

import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from '@ui-sdk/react/segmented-control'
import { Link } from '@tanstack/react-router'
import { useState } from 'react'

import { Button } from '../design-system/primitives/Button/Button'
import { Eyebrow } from '../design-system/primitives/Eyebrow/Eyebrow'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '../design-system/primitives/Popover/Popover'
import { Chevron, Hash } from '../design-system/icons/Icons'
import { useLabels } from '../lib/queries'

const ALL = '__all__'
const count = new Intl.NumberFormat()

export type LabelCount = { name: string; count: number }

export function LabelFilterMenu({
  labels,
  value,
  onChange,
  manage = true,
}: {
  labels: LabelCount[]
  /** The active label, or none for all entries. */
  value?: string
  onChange: (label?: string) => void
  /** Shows the link to the Labels page; off where there is no router (stories). */
  manage?: boolean
}) {
  const [open, setOpen] = useState(false)
  if (labels.length === 0 && !value) return null

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={<Button size="sm" variant={value ? 'primary' : 'secondary'} />}
        className="label-menu-trigger"
        aria-label={value ? `Label filter: #${value}` : 'Label filter: all labels'}
        title={value ? `#${value}` : undefined}
      >
        <Hash size={13} />
        {/* The name gives way first when the header runs out of room; an active label keeps
            it, truncated, because it is state and not a caption. */}
        <span className="label-menu-text" data-label-collapse={value ? undefined : ''}>
          {value ?? 'All labels'}
        </span>
        <Chevron open={open} />
      </PopoverTrigger>
      <PopoverContent side="bottom" align="end" className="label-menu">
        <PopoverTitle className="label-menu-title">
          <Eyebrow tone="secondary">Labels</Eyebrow>
          {manage && (
            <Link to="/labels" className="label-menu-link" onClick={() => setOpen(false)}>
              Manage
            </Link>
          )}
        </PopoverTitle>
        <SegmentedControl
          orientation="vertical"
          aria-label="Filter by label"
          className="label-menu-seg"
          value={value ?? ALL}
          onValueChange={(v) => {
            setOpen(false)
            onChange(v === ALL || !v ? undefined : v)
          }}
        >
          <SegmentedControlIndicator className="label-menu-indicator" />
          <SegmentedControlItem value={ALL} className="label-menu-item">
            <span className="label-menu-name">All entries</span>
          </SegmentedControlItem>
          {labels.map((l) => (
            <SegmentedControlItem key={l.name} value={l.name} className="label-menu-item" title={`#${l.name}`}>
              <Hash size={12} />
              <span className="label-menu-name">{l.name}</span>
              <span className="label-menu-count">{count.format(l.count)}</span>
            </SegmentedControlItem>
          ))}
        </SegmentedControl>
      </PopoverContent>
    </Popover>
  )
}

/** LabelFilterMenu with the account's labels, for a page header. */
export function PageLabelFilter({ label, onChange }: { label?: string; onChange: (label?: string) => void }) {
  const { data: labels } = useLabels()
  if (!labels) return null
  return <LabelFilterMenu labels={labels} value={label} onChange={onChange} />
}
