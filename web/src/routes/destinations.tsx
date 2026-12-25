import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useEffect, useState } from 'react'

import { ConnectionsHeader } from '../components/ConnectionsHeader'
import { DestinationForm } from '../components/DestinationForm'
import { DestinationInspector } from '../components/DestinationInspector'
import { useToast } from '../components/Toast'
import { Plus } from '../design-system/icons/Icons'
import { EmptyState } from '../design-system/patterns/EmptyState/EmptyState'
import { Group, GroupRow } from '../design-system/patterns/Group/Group'
import { List, ListItem, ListRow, ListRowBody, ListRowDescription, ListRowTitle, ListRowTop } from '../design-system/patterns/ListRow/ListRow'
import { PaneHeader, PaneLede, PaneSection, SplitPane, SplitPaneInspector, SplitPaneList } from '../design-system/patterns/SplitPane/SplitPane'
import { Badge } from '../design-system/primitives/Badge/Badge'
import { Button } from '../design-system/primitives/Button/Button'
import { AlertDialog, AlertDialogActions, AlertDialogBackdrop, AlertDialogClose, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from '../design-system/primitives/Dialog/AlertDialog'
import { Drawer, DrawerBackdrop, DrawerBody, DrawerCloseButton, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from '../design-system/primitives/Drawer/Drawer'
import type { CheckResult, Destination } from '../lib/api'
import { PHONE } from '../lib/breakpoints'
import { channelLabel, destinationName, filterLabel, STATUS_LABEL } from '../lib/destinations'
import { compactAgo } from '../lib/format'
import { useKeys } from '../lib/keyboard'
import { currentBrowserEndpoint } from '../lib/push'
import { useDeliveries, useDestinationAction, useDestinationCheck, useDestinations, useLabels, type NewPrinter } from '../lib/queries'
import { useShell } from '../lib/shell'

export const Route = createFileRoute('/destinations')({ component: DestinationsScreen })

function DestinationsScreen() {
  const { data: destinations = [], isPending, error, refetch } = useDestinations()
  const { data: labels = [] } = useLabels()
  const action = useDestinationAction()
  const check = useDestinationCheck()
  const toast = useToast()
  const navigate = useNavigate()
  const { openPrefs } = useShell()

  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [adding, setAdding] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [result, setResult] = useState<(CheckResult & { id: number }) | null>(null)
  const [removing, setRemoving] = useState<Destination | null>(null)
  const [endpoint, setEndpoint] = useState<string | null>(null)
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

  // Turning this device on in Preferences changes the list, and which of them is this one.
  useEffect(() => {
    currentBrowserEndpoint().then(setEndpoint, () => {})
  }, [destinations])

  const selected = destinations.find((d) => d.id === selectedId) ?? destinations[0] ?? null
  const names = labels.map((l) => l.name)

  function open(id: number) {
    setAdding(false)
    setFormError(null)
    setSelectedId(id)
    if (isMobile) setDrawerOpen(true)
  }

  function openAdd() {
    setFormError(null)
    setAdding(true)
    if (isMobile) setDrawerOpen(true)
  }

  const step = (by: number) => {
    const at = destinations.findIndex((d) => d.id === selected?.id)
    const next = destinations[Math.min(destinations.length - 1, Math.max(0, at + by))]
    if (next) {
      setAdding(false)
      setFormError(null)
      setSelectedId(next.id)
    }
  }
  useKeys({ j: () => step(1), k: () => step(-1), n: openAdd })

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

  function runCheck(id: number, kind: 'check' | 'test') {
    setResult(null)
    check.mutate(
      { id, kind },
      {
        onSuccess: (r) => setResult({ ...r, id }),
        onError: (e) => setResult({ ok: false, message: e.message, id }),
      },
    )
  }

  function add(input: NewPrinter) {
    setFormError(null)
    action.mutate(
      { kind: 'create', input },
      {
        onSuccess: (made) => {
          if (!made) return
          setAdding(false)
          setSelectedId(made.id)
          toast({ message: `Added ${destinationName(made)}` })
          runCheck(made.id, 'check')
        },
        onError: (e) => setFormError(e.message),
      },
    )
  }

  function remove() {
    if (!removing) return
    const gone = removing
    setRemoving(null)
    action.mutate(
      { kind: 'remove', id: gone.id },
      {
        onSuccess: () => {
          setDrawerOpen(false)
          toast({ message: `Removed ${destinationName(gone)}` })
        },
        onError: (e) => toast({ message: e.message }),
      },
    )
  }

  const showAdd = adding || !selected
  const pane = showAdd ? (
    <PaneSection>
      <PaneHeader
        title="Add a destination"
        actions={
          selected && (
            <Button variant="quiet" onClick={() => (isMobile ? setDrawerOpen(false) : setAdding(false))}>
              Cancel
            </Button>
          )
        }
      />
      <Group label="Phone or computer" footnote="Open Sidenote on the device you want to add, then turn notifications on in its Preferences.">
        <GroupRow
          title="Set up this device"
          chevron
          onClick={() => {
            setDrawerOpen(false)
            openPrefs()
          }}
        />
      </Group>
      <PaneLede>A ticket printer prints an entry’s title and summary, once per entry.</PaneLede>
      <DestinationForm
        labels={names}
        busy={action.isPending}
        error={formError}
        autoFocus={adding && !isMobile}
        onSave={(values) => add(values as NewPrinter)}
      />
    </PaneSection>
  ) : (
    <Selected
      key={selected.id}
      destination={selected}
      thisDevice={!!endpoint && selected.endpoint === endpoint}
      labels={names}
      busy={action.isPending}
      error={formError}
      checking={check.isPending && check.variables.id === selected.id ? check.variables.kind : null}
      result={result?.id === selected.id ? result : null}
      onSave={(patch) => {
        setFormError(null)
        action.mutate(
          { kind: 'patch', id: selected.id, patch },
          { onSuccess: () => toast({ message: 'Saved changes' }), onError: (e) => setFormError(e.message) },
        )
      }}
      onCheck={(kind) => runCheck(selected.id, kind)}
      onRemove={() => setRemoving(selected)}
    />
  )

  return (
    <main className="ag-root">
      <ConnectionsHeader view="destinations" onView={() => navigate({ to: '/agents' })}>
        <Button variant="primary" size="sm" onClick={openAdd}>
          <Plus size={13} />
          <span>Add<span className="ag-wide-only"> destination</span></span>
        </Button>
      </ConnectionsHeader>

      <SplitPane>
        <SplitPaneList aria-label="Destinations">
          {destinations.length === 0 ? (
            <EmptyState>
              Entries stay in the app. Add a device or a ticket printer to have some of them reach you elsewhere.
            </EmptyState>
          ) : (
            <List>
              {destinations.map((d) => (
                <ListItem key={d.id}>
                  <ListRow selected={(!showAdd && selected?.id === d.id) || undefined} onClick={() => open(d.id)}>
                    <span className="ag-gutter-time">{d.last_ok_at ? compactAgo(d.last_ok_at) : '–'}</span>
                    <ListRowBody>
                      <ListRowTop>
                        <ListRowTitle title={destinationName(d)} dir="auto">
                          {destinationName(d)}
                        </ListRowTitle>
                        {d.status !== 'working' && <Badge>{STATUS_LABEL[d.status]}</Badge>}
                      </ListRowTop>
                      <ListRowDescription>
                        {channelLabel(d)}
                        {endpoint && d.endpoint === endpoint ? ', this device' : ''} · {d.filters.map(filterLabel).join(', ')}
                      </ListRowDescription>
                    </ListRowBody>
                  </ListRow>
                </ListItem>
              ))}
            </List>
          )}
        </SplitPaneList>
        <SplitPaneInspector aria-label="Destination details">{!isMobile && pane}</SplitPaneInspector>
      </SplitPane>

      {isMobile && (
        <Drawer
          side="bottom"
          open={drawerOpen}
          onOpenChange={(next) => {
            setDrawerOpen(next)
            if (!next) setAdding(false)
          }}
        >
          <DrawerBackdrop />
          <DrawerContent initialFocus="content" className="ag-mobile-drawer">
            <DrawerHeader>
              <DrawerTitle>{showAdd ? 'Add a destination' : destinationName(selected)}</DrawerTitle>
              <DrawerDescription className="visually-hidden">What this destination receives, and whether it works</DrawerDescription>
              <DrawerCloseButton />
            </DrawerHeader>
            <DrawerBody>{pane}</DrawerBody>
          </DrawerContent>
        </Drawer>
      )}

      <AlertDialog open={!!removing} onOpenChange={(next) => !next && setRemoving(null)}>
        <AlertDialogBackdrop />
        <AlertDialogContent>
          <AlertDialogTitle>Remove {removing && destinationName(removing)}?</AlertDialogTitle>
          <AlertDialogDescription>
            {removing?.channel === 'printer'
              ? 'Its address and token are deleted, and nothing more is printed. To pause it instead, turn off “Send here”.'
              : 'It stops getting notifications until you turn them on again from the device itself.'}
          </AlertDialogDescription>
          <AlertDialogActions>
            <AlertDialogClose render={<Button variant="quiet" size="sm" />}>Cancel</AlertDialogClose>
            <AlertDialogClose value="confirm" render={<Button size="sm" tone="danger" />} onClick={remove}>
              Remove
            </AlertDialogClose>
          </AlertDialogActions>
        </AlertDialogContent>
      </AlertDialog>
    </main>
  )
}

function Selected(props: Omit<React.ComponentProps<typeof DestinationInspector>, 'deliveries'>) {
  const { data } = useDeliveries(props.destination.id)
  return <DestinationInspector {...props} deliveries={data} />
}
