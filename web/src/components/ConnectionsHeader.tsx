import type { ReactNode } from 'react'

import { PageHeader, PageHeaderActions, PageHeaderLeading, PageHeaderTitle } from '../design-system/patterns/PageHeader/PageHeader'
import { SegmentedControl, SegmentedControlItem } from '../design-system/primitives/SegmentedControl/SegmentedControl'

export type ConnectionsView = 'agents' | 'destinations'

/** The bar both halves of Connections share: who writes to Sidenote, and where it reaches me. */
export function ConnectionsHeader({
  view,
  onView,
  children,
}: {
  view: ConnectionsView
  /** Runs with the other half when it's chosen. */
  onView: (view: ConnectionsView) => void
  /** The page's own actions. */
  children?: ReactNode
}) {
  return (
    <PageHeader className="ag-bar">
      <div className="ag-bar-lead">
        <PageHeaderLeading>
          <div className="ag-bar-title">
            <PageHeaderTitle>Connections</PageHeaderTitle>
          </div>
        </PageHeaderLeading>
        <SegmentedControl
          aria-label="Connections"
          value={view}
          onValueChange={(v) => {
            if ((v === 'agents' || v === 'destinations') && v !== view) onView(v)
          }}
        >
          <SegmentedControlItem value="agents">Agents</SegmentedControlItem>
          <SegmentedControlItem value="destinations">Destinations</SegmentedControlItem>
        </SegmentedControl>
      </div>
      <PageHeaderActions>{children}</PageHeaderActions>
    </PageHeader>
  )
}
