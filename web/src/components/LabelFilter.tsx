// The label filter on phones, where the rail is hidden: one scrolling row of segments under
// the page bar. On desktop the rail's Labels section does the same job.
// Lives in the URL (?label=work), so it survives reload and carries between Today and Days.

import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from '@ui-sdk/react/segmented-control'
import { Link } from '@tanstack/react-router'
import { useEffect, useRef } from 'react'

import { useLabels } from '../lib/queries'

const ALL = '__all__'

export function MobileLabelFilter({ label, onChange }: { label?: string; onChange: (label?: string) => void }) {
  const { data: labels, isPending } = useLabels()
  const row = useRef<HTMLDivElement>(null)
  const names = labels?.map((l) => l.name) ?? []
  if (label && !names.includes(label)) names.unshift(label)

  // A filter chosen elsewhere (the rail, a link) can sit past the edge: scroll it into the
  // row, without moving the page.
  useEffect(() => {
    const el = row.current
    const chip = el?.querySelector<HTMLElement>('[data-checked]')
    if (!el || !chip) return
    const box = el.getBoundingClientRect()
    const at = chip.getBoundingClientRect()
    if (at.left < box.left || at.right > box.right) el.scrollLeft += at.left - box.left - 16
  }, [label, labels])

  // While labels load, keep the strip (with just All) so the Feed | Tasks switch and the list
  // below don't jump 38px when the chips arrive. Only drop it once we know there are none.
  if (!isPending && names.length === 0) return null

  return (
    <div className="lg-mobile-labels" ref={row}>
      <SegmentedControl
        aria-label="Filter by label"
        className="lg-mobile-label-seg"
        value={label ?? ALL}
        onValueChange={(val) => onChange(val === ALL || !val ? undefined : val)}
      >
        <SegmentedControlIndicator className="lg-mobile-label-ind" />
        <SegmentedControlItem value={ALL} className="lg-mobile-label-item">
          All
        </SegmentedControlItem>
        {names.map((name) => (
          <SegmentedControlItem key={name} value={name} className="lg-mobile-label-item" title={`#${name}`}>
            <span className="lg-mobile-label-text">#{name}</span>
          </SegmentedControlItem>
        ))}
      </SegmentedControl>
      <Link to="/labels" className="lg-mobile-label-manage">
        Manage
      </Link>
    </div>
  )
}

/** Route search params for pages that take the label filter. */
export const labelSearch = (raw: Record<string, unknown>): { label?: string } =>
  typeof raw.label === 'string' && raw.label ? { label: raw.label } : {}
