import { Link } from '@tanstack/react-router'

import { Group, GroupRow } from '../design-system/patterns/Group/Group'
import { PaneHeader, PaneSection } from '../design-system/patterns/SplitPane/SplitPane'
import { Button } from '../design-system/primitives/Button/Button'
import { Switch } from '../design-system/primitives/Switch/Switch'
import type { CheckResult, Delivery, Destination } from '../lib/api'
import { channelLabel, deliveryStatus, destinationName, filterLabel, STATUS_LABEL } from '../lib/destinations'
import { ago, when } from '../lib/format'
import type { DestinationPatch } from '../lib/queries'
import { DestinationForm } from './DestinationForm'

/** One destination: whether it works, what it receives, a way to try it, and what it was sent. */
export function DestinationInspector({
  destination: d,
  thisDevice,
  deliveries,
  labels,
  busy,
  error,
  checking,
  result,
  onSave,
  onCheck,
  onRemove,
}: {
  destination: Destination
  /** It's the browser I'm looking at now. */
  thisDevice?: boolean
  /** Undefined while they load. */
  deliveries?: Delivery[]
  labels: string[]
  busy: boolean
  error?: string | null
  /** The check or test that is running. */
  checking?: 'check' | 'test' | null
  /** What the last check or test found. */
  result?: CheckResult | null
  onSave: (patch: DestinationPatch) => void
  onCheck: (kind: 'check' | 'test') => void
  onRemove: () => void
}) {
  const name = destinationName(d)
  const printer = d.channel === 'printer'
  return (
    <PaneSection>
      <PaneHeader fullTitle={name} title={name} />

      <Group label="Status" footnote={d.problem ?? undefined}>
        <GroupRow title="Type" value={thisDevice ? `${channelLabel(d)}, this device` : channelLabel(d)} />
        <GroupRow title="State" value={STATUS_LABEL[d.status]} />
        <GroupRow
          title="Last delivery"
          value={<span className="ag-num">{d.last_ok_at ? ago(d.last_ok_at) : 'None yet'}</span>}
        />
        <GroupRow title="Added" value={<span className="ag-num">{when(d.created_at)}</span>} />
        <GroupRow
          title="Send here"
          control={
            <Switch
              aria-label={`Send to ${name}`}
              checked={d.enabled}
              disabled={busy}
              onCheckedChange={(enabled) => onSave({ enabled })}
            />
          }
        />
      </Group>

      {d.filters.length > 1 && (
        <Group label="Receives" footnote="Several filters can only be changed through the API.">
          {d.filters.map((f) => (
            <GroupRow key={filterLabel(f)} title={filterLabel(f)} />
          ))}
        </Group>
      )}

      <DestinationForm
        key={JSON.stringify([d.id, d.name, d.address, d.filters])}
        destination={d}
        labels={labels}
        busy={busy}
        error={error}
        onSave={onSave}
      />

      <div className="ag-try">
        <div className="ag-token-actions">
          {printer && (
            <Button size="sm" disabled={!!checking} onClick={() => onCheck('check')}>
              {checking === 'check' ? 'Checking…' : 'Check connection'}
            </Button>
          )}
          <Button size="sm" disabled={!!checking} onClick={() => onCheck('test')}>
            {checking === 'test' ? 'Sending…' : printer ? 'Print a test' : 'Send a test'}
          </Button>
        </div>
        <p className="ag-token-note" role="status">
          {!checking && result?.message}
        </p>
      </div>

      <Group label="Recent deliveries" aria-busy={!deliveries || undefined} footnote={printer ? 'Each entry is printed once, even if it comes up again.' : undefined}>
        {deliveries?.length === 0 && <GroupRow title="Nothing sent yet." />}
        {deliveries?.map((v) => (
          <GroupRow
            key={v.id}
            title={<span dir="auto">{v.title}</span>}
            description={v.error ?? undefined}
            value={<span className="ag-num">{deliveryStatus(v)}</span>}
            render={<Link to="/entries/$id" params={{ id: String(v.entry_id) }} />}
          />
        ))}
      </Group>

      <Group>
        <GroupRow title={printer ? 'Remove printer' : 'Remove device'} tone="danger" onClick={onRemove} />
      </Group>
    </PaneSection>
  )
}
