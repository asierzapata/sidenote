// Labels, as a Roster: a hairline list with the entry count in a mono gutter, and a recessed
// inspector on the right where a label is renamed or merged in place. On phones the inspector
// opens in a bottom Drawer when a row is tapped.

import { createFileRoute, Link } from '@tanstack/react-router'
import { Group, GroupRow } from '../design-system/patterns/Group/Group'
import {
  AlertDialog,
  AlertDialogActions,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '../design-system/primitives/Dialog/AlertDialog'
import { Button } from '../design-system/primitives/Button/Button'
import { Drawer, DrawerBackdrop, DrawerBody, DrawerCloseButton, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from '../design-system/primitives/Drawer/Drawer'
import { useEffect, useMemo, useState } from 'react'

import { useToast } from '../components/Toast'
import type { Label } from '../lib/api'
import { formatCount } from '../lib/format'
import { PHONE } from '../lib/breakpoints'
import { useKeys } from '../lib/keyboard'
import { useLabelAction, useLabels } from '../lib/queries'
import { EmptyState } from '../design-system/patterns/EmptyState/EmptyState'
import { PageHeader, PageHeaderLeading, PageHeaderMeta, PageHeaderTitle } from '../design-system/patterns/PageHeader/PageHeader'
import { List, ListItem, ListRow, ListRowBody, ListRowTitle, ListRowTop } from '../design-system/patterns/ListRow/ListRow'
import { Select, SelectTrigger, SelectContent, SelectItem } from '../design-system/primitives/Select/Select'
import { Field, FieldError, FieldLabel } from '../design-system/primitives/Field/Field'
import { Input } from '../design-system/primitives/Input/Input'
import { Separator } from '../design-system/primitives/Separator/Separator'
import { PaneHeader, PaneLede, PaneSection, SplitPane, SplitPaneInspector, SplitPaneList } from '../design-system/patterns/SplitPane/SplitPane'
import { Property, PropertyList } from '../design-system/patterns/PropertyList/PropertyList'
import { Form, FormActions } from '../design-system/patterns/Form/Form'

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
      <PaneLede>No labels yet. Labels appear here once an entry carries one.</PaneLede>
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

      <SplitPane>
        <SplitPaneList aria-label="Labels">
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
        </SplitPaneList>

        <SplitPaneInspector aria-label="Label details">
          {inspector}
        </SplitPaneInspector>
      </SplitPane>

      {isMobile && (
        <Drawer side="bottom" open={drawerOpen} onOpenChange={setDrawerOpen}>
          <DrawerBackdrop />
          <DrawerContent initialFocus="content" className="ag-mobile-drawer">
            <DrawerHeader>
              <DrawerTitle title={selected ? `#${selected.name}` : undefined}>
                {selected ? `#${selected.name}` : 'Label'}
              </DrawerTitle>
              <DrawerDescription className="visually-hidden">Rename or merge this label</DrawerDescription>
              <DrawerCloseButton />
            </DrawerHeader>
            <DrawerBody>{inspector}</DrawerBody>
          </DrawerContent>
        </Drawer>
      )}
    </main>
  )
}

function LabelInspector({ label, labels, onMerged }: { label: Label; labels: Label[]; onMerged: () => void }) {
  const [name, setName] = useState(label.name)
  const [into, setInto] = useState<string | null>(null)
  const [confirmMerge, setConfirmMerge] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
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
    <PaneSection>
      <PaneHeader
        fullTitle={`#${label.name}`}
        title={`#${label.name}`}
        actions={
          <Link to="/search" search={{ label: label.name }} className="ag-link">
          View entries →
        </Link>
        }
      />

      <PropertyList>
        <Property label="Carried by"><span className="ag-num">{entries(label.count)}</span></Property>
      </PropertyList>

      <PaneLede>
        Renaming or merging changes every entry that carries the label. An agent that keeps using the old name
        brings it back.
      </PaneLede>

      <Separator />

      <Form
        onSubmit={(e) => {
          e.preventDefault()
          if (!renameDirty || rename.isPending) return
          rename.mutate(
            { kind: 'rename', id: label.id, name: clean },
            { onSuccess: (l) => toast({ message: `Renamed to #${l ? l.name : clean}` }) },
          )
        }}
      >
        <Field invalid={!!rename.error}>
          <FieldLabel>Name</FieldLabel>
          <Input
           
            value={name}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            onValueChange={(v) => setName(v.toLowerCase())}
          />
          {rename.error && <FieldError match>{rename.error.message}</FieldError>}
        </Field>
        {renameDirty && (
          <FormActions className="reveal">
            <Button variant="quiet" size="sm" onClick={() => setName(label.name)}>
              Reset
            </Button>
            <Button type="submit" variant="primary" size="sm" disabled={rename.isPending}>
              {rename.isPending ? 'Renaming…' : 'Rename'}
            </Button>
          </FormActions>
        )}
      </Form>

      {others.length > 0 && (
        <>
          <Separator />
          <Form
            onSubmit={(e) => {
              e.preventDefault()
              if (!target || merge.isPending) return
              setConfirmMerge(true)
            }}
          >
            <Field invalid={!!merge.error}>
              <FieldLabel>Merge into</FieldLabel>
              <Select
                items={others.map((l) => ({ value: String(l.id), label: `#${l.name}` }))}
                value={into}
                onValueChange={(v) => setInto(v ?? null)}
                placeholder="Choose a label"
              >
                <SelectTrigger />
                <SelectContent>
                  {others.map((l) => (
                    <SelectItem key={l.id} value={String(l.id)} meta={formatCount(l.count)}>
                      #{l.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {merge.error && <FieldError match>{merge.error.message}</FieldError>}
            </Field>
            {target && (
              <FormActions className="reveal">
                <Button type="submit" variant="primary" size="sm" disabled={merge.isPending}>
                  {merge.isPending ? 'Merging…' : `Merge and remove #${label.name}`}
                </Button>
              </FormActions>
            )}
          </Form>
        </>
      )}

      {label.count === 0 && (
        <>
          <Separator />
          <Group label="Unused label">
            <GroupRow
              title={remove.isPending ? 'Deleting…' : 'Delete unused'}
              tone="danger"
              disabled={remove.isPending}
              onClick={() => setConfirmDelete(true)}
            />
          </Group>
        </>
      )}

      <AlertDialog open={confirmMerge} onOpenChange={setConfirmMerge}>
        <AlertDialogBackdrop />
        <AlertDialogContent>
          <AlertDialogTitle>Merge #{label.name} into #{target?.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            Every entry carrying #{label.name} will move to #{target?.name}, and #{label.name} will be removed. This can't be undone.
          </AlertDialogDescription>
          <AlertDialogActions>
            <AlertDialogClose render={<Button variant="quiet" size="sm" />}>Cancel</AlertDialogClose>
            <Button
              tone="danger"
              size="sm"
              disabled={merge.isPending || !target}
              onClick={() => {
                if (!target || merge.isPending) return
                merge.mutate(
                  { kind: 'merge', id: label.id, into: target.id },
                  {
                    onSuccess: () => {
                      setConfirmMerge(false)
                      toast({ message: `Merged into #${target.name}` })
                      onMerged()
                    },
                  },
                )
              }}
            >
              {merge.isPending ? 'Merging…' : `Merge into #${target?.name}`}
            </Button>
          </AlertDialogActions>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogBackdrop />
        <AlertDialogContent>
          <AlertDialogTitle>Delete #{label.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            This unused label will be removed permanently.
          </AlertDialogDescription>
          <AlertDialogActions>
            <AlertDialogClose render={<Button variant="quiet" size="sm" />}>Cancel</AlertDialogClose>
            <Button
              tone="danger"
              size="sm"
              disabled={remove.isPending}
              onClick={() =>
                remove.mutate(
                  { kind: 'delete', id: label.id },
                  {
                    onSuccess: () => {
                      setConfirmDelete(false)
                      toast({ message: `Deleted #${label.name}` })
                      onMerged()
                    },
                    onError: (err) => toast({ message: err.message }),
                  },
                )
              }
            >
              {remove.isPending ? 'Deleting…' : 'Delete'}
            </Button>
          </AlertDialogActions>
        </AlertDialogContent>
      </AlertDialog>
    </PaneSection>
  )
}
