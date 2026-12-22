import { useMemo, useState } from 'react'

import { EmptyState } from '../../design-system/patterns/EmptyState/EmptyState'
import { Group, GroupRow } from '../../design-system/patterns/Group/Group'
import { ListRow, ListRowBody } from '../../design-system/patterns/ListRow/ListRow'
import { Section, SectionMeta } from '../../design-system/patterns/Section/Section'
import { Badge } from '../../design-system/primitives/Badge/Badge'
import { Button } from '../../design-system/primitives/Button/Button'
import { SegmentedControl, SegmentedControlItem } from '../../design-system/primitives/SegmentedControl/SegmentedControl'
import {
  DEVICE_LABELS,
  appName,
  bucketScreenTime,
  clock,
  dur,
  type ApiScreenTime,
  type ScreenTimeDevice,
} from '../../lib/activity'

type DeviceFilter = 'all' | 'mac' | 'iphone' | 'ipad'
type BlockSize = 15 | 30 | 60

export function ScreenTimeView({
  data,
  loading,
  error,
  onRetry,
}: {
  data?: ApiScreenTime
  loading?: boolean
  error?: Error | null
  onRetry?: () => void
}) {
  const [device, setDevice] = useState<DeviceFilter>('all')
  const [blockSize, setBlockSize] = useState<BlockSize>(30)
  const [selectedStart, setSelectedStart] = useState<number | null>(null)

  const filteredSpans = useMemo(() => {
    const spans = data?.spans ?? []
    return device === 'all' ? spans : spans.filter((s) => s.device === device)
  }, [data?.spans, device])

  const blocks = useMemo(() => bucketScreenTime(filteredSpans, blockSize), [filteredSpans, blockSize])

  const selectedBlock = useMemo(
    () => (selectedStart != null ? blocks.find((b) => b.start === selectedStart) ?? null : null),
    [blocks, selectedStart],
  )

  const { apps, sites, deviceTotals, totalSeconds } = useMemo(() => {
    const appMap = new Map<string, { target: string; label: string; device: ScreenTimeDevice; seconds: number }>()
    const siteMap = new Map<string, { target: string; device: ScreenTimeDevice; seconds: number }>()
    const devMap = new Map<ScreenTimeDevice, number>()

    for (const s of data?.spans ?? []) {
      if (s.kind === 'app') devMap.set(s.device, (devMap.get(s.device) ?? 0) + s.seconds)
    }

    for (const s of filteredSpans) {
      if (s.kind === 'app') {
        const key = `${s.device}:${s.target}`
        const prev = appMap.get(key)
        if (prev) prev.seconds += s.seconds
        else appMap.set(key, { target: s.target, label: appName(s.target), device: s.device, seconds: s.seconds })
      } else {
        const key = `${s.device}:${s.target}`
        const prev = siteMap.get(key)
        if (prev) prev.seconds += s.seconds
        else siteMap.set(key, { target: s.target, device: s.device, seconds: s.seconds })
      }
    }

    const apps = [...appMap.values()].sort((a, b) => b.seconds - a.seconds || a.label.localeCompare(b.label))
    const sites = [...siteMap.values()].sort((a, b) => b.seconds - a.seconds || a.target.localeCompare(b.target))
    const deviceTotals = (['mac', 'iphone', 'ipad', 'other'] as ScreenTimeDevice[])
      .map((d) => ({ device: d, seconds: devMap.get(d) ?? 0 }))
      .filter((d) => d.seconds > 0)
    const totalSeconds = apps.reduce((sum, a) => sum + a.seconds, 0)
    return { apps, sites, deviceTotals, totalSeconds }
  }, [data?.spans, filteredSpans])

  if (loading && !data) {
    return <EmptyState title="Screen Time">Reading Screen Time…</EmptyState>
  }
  if (error) {
    return (
      <EmptyState
        title="Screen Time"
        action={
          onRetry ? (
            <Button variant="primary" onClick={onRetry}>
              Try again
            </Button>
          ) : undefined
        }
      >
        Couldn't read Screen Time: {error.message}
      </EmptyState>
    )
  }
  if (!data || data.spans.length === 0) {
    return (
      <EmptyState title="No Screen Time for this day">
        Grant Full Disk Access to Sidenote Activity in System Settings to import Mac, iPhone and iPad app and website activity.
      </EmptyState>
    )
  }

  const blockMaxSec = blockSize * 60

  return (
    <div className="st">
      <div className="st-bar">
        <SegmentedControl
          value={device}
          onValueChange={(v) => {
            if (!v) return
            setDevice(v as DeviceFilter)
            setSelectedStart(null)
          }}
          aria-label="Device"
          size="sm"
        >
          <SegmentedControlItem value="all">All</SegmentedControlItem>
          <SegmentedControlItem value="mac">Mac</SegmentedControlItem>
          <SegmentedControlItem value="iphone">iPhone</SegmentedControlItem>
          <SegmentedControlItem value="ipad">iPad</SegmentedControlItem>
        </SegmentedControl>

        <SegmentedControl
          value={String(blockSize)}
          onValueChange={(v) => {
            if (!v) return
            setBlockSize(Number(v) as BlockSize)
            setSelectedStart(null)
          }}
          aria-label="Block size"
          size="sm"
        >
          <SegmentedControlItem value="15">15m</SegmentedControlItem>
          <SegmentedControlItem value="30">30m</SegmentedControlItem>
          <SegmentedControlItem value="60">60m</SegmentedControlItem>
        </SegmentedControl>
      </div>

      <div className="st-summary">
        <span className="st-total">{dur(totalSeconds)}</span>
        <span className="st-devices">
          {deviceTotals.map((d) => (
            <span key={d.device} className="st-device-stat">
              {DEVICE_LABELS[d.device]} {dur(d.seconds)}
            </span>
          ))}
        </span>
      </div>

      {blocks.length === 0 ? (
        <EmptyState title={`No ${device === 'all' ? '' : `${DEVICE_LABELS[device]} `}activity`}>
          Nothing recorded for this filter on this day.
        </EmptyState>
      ) : (
        <div className="st-grid">
          <Section title="Timeline" meta={<SectionMeta>{blocks.length} blocks</SectionMeta>}>
            <div className="st-blocks">
              {blocks.map((block) => {
                const activeSec = block.appSeconds > 0 ? block.appSeconds : Math.round(block.primary.seconds)
                const pct = Math.min(100, Math.max(4, Math.round((activeSec / blockMaxSec) * 100)))
                const isSelected = selectedBlock?.start === block.start
                return (
                  <div key={block.start} className="st-block-wrap">
                    <ListRow
                      selected={isSelected}
                      onClick={() => setSelectedStart(isSelected ? null : block.start)}
                    >
                      <span className="st-block-time">{clock(block.start)}</span>
                      <ListRowBody>
                        <span className="st-block-head">
                          <span className="st-block-primary">{block.primary.label}</span>
                          <span className="st-block-dur">{dur(activeSec)}</span>
                        </span>
                        <span className="st-meter" aria-hidden="true">
                          <span className="st-meter-fill" style={{ width: `${pct}%` }} />
                        </span>
                      </ListRowBody>
                    </ListRow>
                    {isSelected && (
                      <div className="st-block-detail">
                        <Group>
                          {block.items.map((item) => (
                            <GroupRow
                              key={`${item.kind}:${item.device}:${item.target}`}
                              title={item.label}
                              description={item.kind === 'web' ? 'Website' : undefined}
                              value={
                                <span className="st-row-val">
                                  {device === 'all' && <Badge size="sm">{DEVICE_LABELS[item.device]}</Badge>}
                                  <span className="st-dur">{dur(item.seconds)}</span>
                                </span>
                              }
                            />
                          ))}
                        </Group>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </Section>

          <div className="st-side">
            {apps.length > 0 && (
              <Section title="Apps" meta={<SectionMeta>{apps.length}</SectionMeta>}>
                <Group>
                  {apps.slice(0, 12).map((a) => (
                    <GroupRow
                      key={`${a.device}:${a.target}`}
                      title={a.label}
                      value={
                        <span className="st-row-val">
                          {device === 'all' && <Badge size="sm">{DEVICE_LABELS[a.device]}</Badge>}
                          <span className="st-dur">{dur(a.seconds)}</span>
                        </span>
                      }
                    />
                  ))}
                </Group>
              </Section>
            )}

            {sites.length > 0 && (
              <Section title="Websites" meta={<SectionMeta>{sites.length}</SectionMeta>}>
                <Group>
                  {sites.slice(0, 12).map((s) => (
                    <GroupRow
                      key={`${s.device}:${s.target}`}
                      title={s.target}
                      value={
                        <span className="st-row-val">
                          {device === 'all' && <Badge size="sm">{DEVICE_LABELS[s.device]}</Badge>}
                          <span className="st-dur">{dur(s.seconds)}</span>
                        </span>
                      }
                    />
                  ))}
                </Group>
              </Section>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
