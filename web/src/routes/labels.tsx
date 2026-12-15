// Labels, as a Roster: a hairline list with the entry count in a mono gutter, and a recessed
// inspector on the right where a label is renamed or merged in place. On phones the inspector
// opens in a bottom Drawer when a row is tapped.

import { createFileRoute, Link } from '@tanstack/react-router'
import { Button } from '../design-system/primitives/Button/Button'
import {
  Drawer,
  DrawerBackdrop,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
} from '@ui-sdk/react/drawer'
import { Field, FieldError, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from '@ui-sdk/react/select'
import { Separator } from '@ui-sdk/react/separator'
import { useEffect, useMemo, useState } from 'react'

import { Check, Close } from '../components/Icons'
import { useToast } from '../components/Toast'
import type { Label } from '../lib/api'
import { formatCount } from '../lib/format'
import { PHONE } from '../lib/breakpoints'
import { useKeys } from '../lib/keyboard'
import { useLabelAction, useLabels } from '../lib/queries'
import { EmptyState } from '../design-system/patterns/EmptyState/EmptyState'
import { PageHeader, PageHeaderLeading, PageHeaderMeta, PageHeaderTitle } from '../design-system/patterns/PageHeader/PageHeader'
import { List, ListItem, ListRow, ListRowBody, ListRowTitle, ListRowTop } from '../design-system/patterns/ListRow/ListRow'
import { Eyebrow } from '../design-system/primitives/Eyebrow/Eyebrow'

export const Route = createFileRoute('/labels')({ component: LabelsScreen })

const entries = (n: number) => (n === 1 ? '1 entry' : `${formatCount(n)} entries`)

function LabelsScreen() {
  const { data: labels = [], isPending, error, refetch } = useLabels()
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [isMobile, setIsMobile] = useState(() => window.matchMedia(PHONE).matches)
  const [drawerOpen, setDrawerOpen] = useState(false)

  useEffect(() => {
    const mq = window.matchMedia(PHONE)
    const onChange = () => {
      setIsMobile(mq.matches)
      if (!mq.matches) setDrawerOpen(false)
    }
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  const selected = useMemo(
    () => labels.find((l) => l.id === selectedId) ?? labels[0] ?? null,
    [labels, selectedId],
  )

  useKeys({
    j: () => {
      const idx = selected ? labels.findIndex((l) => l.id === selected.id) : -1
      const next = labels[Math.min(labels.length - 1, idx + 1)]
      if (next) setSelectedId(next.id)
    },
    k: () => {
      const idx = selected ? labels.findIndex((l) => l.id === selected.id) : 0
      const prev = labels[Math.max(0, idx - 1)]
      if (prev) setSelectedId(prev.id)
    },
  })

  if (isPending) return <main className="lg-loading" aria-busy="true" />
  if (error) {
    return (
      <main className="ag-error">
        <p className="quiet">{error.message}</p>
        <Button size="sm" onClick={() => refetch()}>
          Retry
        </Button>
      </main>
    )
  }

  // After a merge the selected label is gone; the inspector falls back to the first row.
  const inspector = selected ? (
    <LabelInspector
      key={selected.id}
      label={selected}
      labels={labels}
      onMerged={() => {
        setSelectedId(null)
        setDrawerOpen(false)
      }}
    />
  ) : (
    <div className="ag-pane-empty">
      <p className="ag-pane-lede">No labels yet. Labels appear here once an entry carries one.</p>
    </div>
  )

  return (
    <main className="ag-root">
      <PageHeader className="ag-bar">
        <PageHeaderLeading>
          <PageHeaderTitle>Labels</PageHeaderTitle>
          <PageHeaderMeta className="lb-bar-meta">
            {formatCount(labels.length)} {labels.length === 1 ? 'label' : 'labels'}
          </PageHeaderMeta>
        </PageHeaderLeading>
      </PageHeader>

      <div className="ag-split">
        <section className="ag-list-pane" aria-label="Labels">
          {labels.length === 0 ? (
            <EmptyState>No labels yet. Labels appear here once an entry carries one.</EmptyState>
          ) : (
            <List>
              {labels.map((l) => (
                <ListItem key={l.id}>
                  <ListRow
                    className="lb-row"
                    selected={((!isMobile || drawerOpen) && selected?.id === l.id) || undefined}
                    onClick={() => {
                      setSelectedId(l.id)
                      if (isMobile) setDrawerOpen(true)
                    }}
                  >
                    <span className="ag-gutter-time lb-gutter">{formatCount(l.count)}</span>
                    <ListRowBody>
                      <ListRowTop>
                        <ListRowTitle title={`#${l.name}`} dir="auto">
                          #{l.name}
                        </ListRowTitle>
                        <span className="ag-inline-seen lb-inline-count">{formatCount(l.count)}</span>
                      </ListRowTop>
                    </ListRowBody>
                  </ListRow>
                </ListItem>
              ))}
            </List>
          )}
        </section>

        <aside className="ag-inspector" aria-label="Label details">
          {inspector}
        </aside>
      </div>

      {isMobile && (
        <Drawer side="bottom" open={drawerOpen} onOpenChange={setDrawerOpen}>
          <DrawerBackdrop className="ag-drawer-backdrop" />
          <DrawerContent initialFocus="content" className="ag-mobile-drawer">
            <div className="ag-drawer-head">
              <DrawerTitle className="ag-drawer-title" title={selected ? `#${selected.name}` : undefined}>
                {selected ? `#${selected.name}` : 'Label'}
              </DrawerTitle>
              <DrawerDescription className="visually-hidden">Rename or merge this label</DrawerDescription>
              <DrawerClose render={<Button variant="quiet" iconOnly />} aria-label="Close">
                <Close size={15} />
              </DrawerClose>
            </div>
            <div className="ag-drawer-body">{inspector}</div>
          </DrawerContent>
        </Drawer>
      )}
    </main>
  )
}

function LabelInspector({ label, labels, onMerged }: { label: Label; labels: Label[]; onMerged: () => void }) {
  const [name, setName] = useState(label.name)
  const [into, setInto] = useState<string | null>(null)
  const rename = useLabelAction()
  const merge = useLabelAction()
  const remove = useLabelAction()
  const toast = useToast()

  useEffect(() => setName(label.name), [label.name])

  const others = labels.filter((l) => l.id !== label.id)
  const target = others.find((l) => String(l.id) === into)
  const clean = name.trim()
  const renameDirty = !!clean && clean !== label.name

  return (
    <div className="ag-pane-section">
      <div className="ag-pane-head">
        <div className="ag-pane-ident">
          <h2 className="ag-pane-title" title={`#${label.name}`} dir="auto">
            #{label.name}
          </h2>
        </div>
        <Link to="/search" search={{ label: label.name }} className="ag-link">
          View entries →
        </Link>
      </div>

      <dl className="ag-kv-list">
        <div className="ag-kv">
          <dt>Carried by</dt>
          <dd className="ag-num">{entries(label.count)}</dd>
        </div>
      </dl>

      <p className="ag-pane-lede">
        Renaming or merging changes every entry that carries the label. An agent that keeps using the old name
        brings it back.
      </p>

      <Separator className="lg-sep" />

      <form
        className="ag-form-stack"
        onSubmit={(e) => {
          e.preventDefault()
          if (!renameDirty || rename.isPending) return
          rename.mutate(
            { kind: 'rename', id: label.id, name: clean },
            { onSuccess: (l) => toast({ message: `Renamed to #${l ? l.name : clean}` }) },
          )
        }}
      >
        <Field className="ag-field" invalid={!!rename.error}>
          <FieldLabel className="ag-field-label">Name</FieldLabel>
          <Input
            className="ag-input"
            value={name}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            onValueChange={(v) => setName(v.toLowerCase())}
          />
          {rename.error && <FieldError match>{rename.error.message}</FieldError>}
        </Field>
        {renameDirty && (
          <div className="ag-pane-actions reveal">
            <Button variant="quiet" size="sm" onClick={() => setName(label.name)}>
              Reset
            </Button>
            <Button type="submit" variant="primary" size="sm" disabled={rename.isPending}>
              {rename.isPending ? 'Renaming…' : 'Rename'}
            </Button>
          </div>
        )}
      </form>

      {others.length > 0 && (
        <>
          <Separator className="lg-sep" />
          <form
            className="ag-form-stack"
            onSubmit={(e) => {
              e.preventDefault()
              if (!target || merge.isPending) return
              merge.mutate(
                { kind: 'merge', id: label.id, into: target.id },
                {
                  onSuccess: () => {
                    toast({ message: `Merged into #${target.name}` })
                    onMerged()
                  },
                },
              )
            }}
          >
            <Field className="ag-field" invalid={!!merge.error}>
              <FieldLabel className="ag-field-label">Merge into</FieldLabel>
              <Select
                items={others.map((l) => ({ value: String(l.id), label: `#${l.name}` }))}
                value={into}
                onValueChange={(v) => setInto(v ?? null)}
                placeholder="Choose a label"
                presentation="auto"
              >
                <SelectTrigger className="ag-select-trigger">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent side="bottom" align="start" sideOffset={4} className="ag-select-content">
                  {others.map((l) => (
                    <SelectItem key={l.id} value={String(l.id)} className="ag-select-item">
                      <span className="lb-select-name">#{l.name}</span>
                      <span className="lb-select-count">{formatCount(l.count)}</span>
                      <SelectItemIndicator className="ag-select-check">
                        <Check size={12} />
                      </SelectItemIndicator>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {merge.error && <FieldError match>{merge.error.message}</FieldError>}
            </Field>
            {target && (
              <div className="ag-pane-actions reveal">
                <Button type="submit" variant="primary" size="sm" disabled={merge.isPending}>
                  {merge.isPending ? 'Merging…' : `Merge and remove #${label.name}`}
                </Button>
              </div>
            )}
          </form>
        </>
      )}

      {label.count === 0 && (
        <>
          <Separator className="lg-sep" />
          <div className="ag-danger-zone">
            <Eyebrow>Unused label</Eyebrow>
            <div className="ag-cred-actions">
              <Button
                variant="quiet" tone="danger" size="sm"
                disabled={remove.isPending}
                onClick={() =>
                  remove.mutate(
                    { kind: 'delete', id: label.id },
                    {
                      onSuccess: () => {
                        toast({ message: `Deleted #${label.name}` })
                        onMerged()
                      },
                      onError: (err) => toast({ message: err.message }),
                    },
                  )
                }
              >
                {remove.isPending ? 'Deleting…' : 'Delete unused'}
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
