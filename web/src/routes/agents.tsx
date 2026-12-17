import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { AlertDialog, AlertDialogActions, AlertDialogBackdrop, AlertDialogClose, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from '../design-system/primitives/Dialog/AlertDialog'
import { Button } from '../design-system/primitives/Button/Button'
import { Drawer, DrawerBackdrop, DrawerBody, DrawerCloseButton, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from '../design-system/primitives/Drawer/Drawer'
import {
  SegmentedControl as BaseSegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem as BaseSegmentedControlItem,
} from '@ui-sdk/react/segmented-control'
import { SegmentedControl, SegmentedControlItem } from '../design-system/primitives/SegmentedControl/SegmentedControl'
import { useEffect, useMemo, useRef, useState } from 'react'

import { Plus } from '../design-system/icons/Icons'
import { useToast } from '../components/Toast'
import type { Agent, AgentScope } from '../lib/api'
import { ago, formatCount, when } from '../lib/format'
import { PHONE } from '../lib/breakpoints'
import { useKeys } from '../lib/keyboard'
import { useAgentAction, useAgents, useContextItems, useScorecard, type NewToken } from '../lib/queries'
import { Eyebrow } from '../design-system/primitives/Eyebrow/Eyebrow'
import { EmptyState } from '../design-system/patterns/EmptyState/EmptyState'
import { PageHeader, PageHeaderActions, PageHeaderLeading, PageHeaderMeta, PageHeaderTitle } from '../design-system/patterns/PageHeader/PageHeader'
import { List, ListItem, ListRow, ListRowBody, ListRowDescription, ListRowTitle, ListRowTop } from '../design-system/patterns/ListRow/ListRow'
import { Select, SelectTrigger, SelectContent, SelectItem } from '../design-system/primitives/Select/Select'
import { Field, FieldError, FieldGroup, FieldLabel } from '../design-system/primitives/Field/Field'
import { Input } from '../design-system/primitives/Input/Input'
import { Badge } from '../design-system/primitives/Badge/Badge'
import { PaneHeader, PaneLede, PaneSection, SplitPane, SplitPaneInspector, SplitPaneList } from '../design-system/patterns/SplitPane/SplitPane'
import { Property, PropertyList } from '../design-system/patterns/PropertyList/PropertyList'
import { Group, GroupRow } from '../design-system/patterns/Group/Group'
import { AgentMark } from '../design-system/primitives/AgentMark/AgentMark'
import { AGENT_MARK_COLORS, AGENT_MARK_SHAPES, type AgentMarkColor, type AgentMarkShape } from '../design-system/primitives/AgentMark/agent-marks'
import { AgentMarkPicker } from '../components/AgentMarkPicker'
import { AGENT_COLOR_HEX, agentColorName, agentMark, defaultAgentShape, setShapeOverride, useAgentShapes } from '../lib/agent-identity'
import { Form, FormActions } from '../design-system/patterns/Form/Form'

type Lives = 'machine' | 'chat'

export const Route = createFileRoute('/agents')({
  validateSearch: (search: Record<string, unknown>): { new?: Lives } =>
    search.new === 'machine' || search.new === 'chat' ? { new: search.new } : {},
  component: AgentsScreen,
})

const CADENCE_PRESETS: { value: string; label: string; minutes: number | null }[] = [
  { value: 'none', label: 'Whenever it has something', minutes: null },
  { value: '60', label: 'Every hour', minutes: 60 },
  { value: '1440', label: 'Every day', minutes: 24 * 60 },
  { value: '10080', label: 'Every week', minutes: 7 * 24 * 60 },
]

function cadenceLabel(minutes: number | null): string {
  const found = CADENCE_PRESETS.find((o) => o.minutes === minutes)
  if (found) return found.label
  return minutes ? `Every ${formatCount(minutes)} min` : 'Whenever it has something'
}

function compactAgo(iso: string | null) {
  if (!iso) return 'never'
  return ago(iso).replace(' min ago', 'm').replace(' h ago', 'h')
}

function AgentsScreen() {
  const { data: agents = [], isPending, error, refetch } = useAgents()
  const action = useAgentAction()
  const toast = useToast()

  const [filter, setFilter] = useState<'all' | 'quiet'>('all')
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [creating, setCreating] = useState(false)
  const [lives, setLives] = useState<Lives>('machine')
  const [mintedToken, setMintedToken] = useState<(NewToken & { name: string }) | null>(null)
  const [confirmState, setConfirmState] = useState<{ agent: Agent; kind: 'rotate' | 'revoke' } | null>(null)
  const [isMobile, setIsMobile] = useState(() => window.matchMedia(PHONE).matches)
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false)

  const [newName, setNewName] = useState('')
  const [newDescription, setNewDescription] = useState('')
  const [newScope, setNewScope] = useState<AgentScope>('write')
  const [newColor, setNewColor] = useState<AgentMarkColor>('ink')
  const [newShape, setNewShape] = useState<AgentMarkShape>('circle')
  // A shape chosen before the agent has an id waits here until the list shows the new agent.
  const pendingShape = useRef<{ name: string; shape: AgentMarkShape } | null>(null)
  useAgentShapes()
  const [newInterval, setNewInterval] = useState<number | null>(null)
  const [formError, setFormError] = useState<string | null>(null)

  useEffect(() => {
    const mq = window.matchMedia(PHONE)
    const onChange = () => {
      setIsMobile(mq.matches)
      if (!mq.matches) setMobileDrawerOpen(false)
    }
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  const quietCount = useMemo(() => agents.filter((a) => a.quiet).length, [agents])
  const visible = useMemo(
    () => (filter === 'quiet' ? agents.filter((a) => a.quiet) : agents),
    [agents, filter],
  )
  const selected = useMemo(
    () => visible.find((a) => a.id === selectedId) ?? visible[0] ?? null,
    [visible, selectedId],
  )

  function openCreate(kind: Lives = 'machine') {
    setLives(kind)
    setFormError(null)
    setNewName('')
    setNewDescription('')
    setNewScope('write')
    setNewColor(AGENT_MARK_COLORS[(agents.length + 1) % AGENT_MARK_COLORS.length]!)
    setNewShape(AGENT_MARK_SHAPES[agents.length % AGENT_MARK_SHAPES.length]!)
    setNewInterval(null)
    setMintedToken(null)
    setCreating(true)
    if (isMobile) setMobileDrawerOpen(true)
  }

  useKeys({
    j: () => {
      if (visible.length === 0) return
      const idx = selected ? visible.findIndex((a) => a.id === selected.id) : -1
      const next = visible[Math.min(visible.length - 1, idx + 1)]
      if (next) {
        setCreating(false)
        setSelectedId(next.id)
      }
    },
    k: () => {
      if (visible.length === 0) return
      const idx = selected ? visible.findIndex((a) => a.id === selected.id) : 0
      const prev = visible[Math.max(0, idx - 1)]
      if (prev) {
        setCreating(false)
        setSelectedId(prev.id)
      }
    },
    n: () => openCreate(),
  })

  const search = Route.useSearch()
  const navigate = useNavigate()
  useEffect(() => {
    if (!search.new || isPending) return
    openCreate(search.new)
    navigate({ to: '/agents', search: {}, replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search.new, isPending])

  // A chat app approved while its instructions are open lands here as a new agent: show it.
  const knownIds = useRef<Set<number> | null>(null)
  const waitingForChat = creating && lives === 'chat'
  useEffect(() => {
    if (!waitingForChat) {
      knownIds.current = null
      return
    }
    if (!knownIds.current) {
      knownIds.current = new Set(agents.map((a) => a.id))
      return
    }
    const arrived = agents.find((a) => !knownIds.current!.has(a.id))
    if (arrived) {
      setCreating(false)
      setSelectedId(arrived.id)
      toast({ message: `${arrived.connected_app ?? 'A chat app'} connected as ${arrived.name}` })
    }
  }, [waitingForChat, agents, toast])

  useEffect(() => {
    const pending = pendingShape.current
    const made = pending && agents.find((a) => a.name === pending.name)
    if (pending && made) {
      setShapeOverride(made.id, pending.shape)
      pendingShape.current = null
    }
  }, [agents])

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

  function handleCreate(e: React.FormEvent) {
    e.preventDefault()
    const clean = newName.trim()
    if (!clean || action.isPending) return
    setFormError(null)
    action.mutate(
      {
        kind: 'create',
        name: clean,
        color: AGENT_COLOR_HEX[newColor],
        description: newDescription.trim(),
        scope: newScope,
        ...(newInterval ? { expected_interval_minutes: newInterval } : {}),
      },
      {
        onSuccess: (token) => {
          pendingShape.current = { name: clean, shape: newShape }
          setCreating(false)
          if (token) setMintedToken({ name: clean, ...token })
          toast({ message: `Created ${clean}` })
        },
        onError: (err) => setFormError(err.message),
      },
    )
  }

  function handleConfirm() {
    if (!confirmState) return
    const { agent, kind } = confirmState
    setConfirmState(null)
    if (kind === 'rotate') {
      action.mutate(
        { kind: 'rotate', id: agent.id },
        {
          onSuccess: (token) => {
            if (token) {
              setMintedToken({ name: agent.name, ...token })
              if (isMobile) setMobileDrawerOpen(true)
            }
          },
          onError: (err) => toast({ message: err.message }),
        },
      )
    } else {
      action.mutate(
        { kind: 'revoke', id: agent.id },
        {
          onSuccess: () => {
            setMintedToken((cur) => (cur?.name === agent.name ? null : cur))
            setMobileDrawerOpen(false)
            toast({ message: `${agent.name} revoked` })
          },
          onError: (err) => toast({ message: err.message }),
        },
      )
    }
  }

  const paneContent = mintedToken ? (
    <TokenRevealBlock {...mintedToken} onDone={() => setMintedToken(null)} />
  ) : creating || agents.length === 0 ? (
    <PaneSection>
      <PaneHeader overline={<Eyebrow>New correspondent</Eyebrow>} title="Create agent" actions={agents.length > 0 && (
          <Button variant="quiet" onClick={() => setCreating(false)}>
            Cancel
          </Button>
        )} />
      <SegmentedControl
        aria-label="Where the agent lives"
        className="ag-lives"
        value={lives}
        onValueChange={(v) => {
          if (v === 'machine' || v === 'chat') setLives(v)
        }}
      >
        <SegmentedControlItem value="machine">
          Lives in a machine
        </SegmentedControlItem>
        <SegmentedControlItem value="chat">
          Lives in a chat
        </SegmentedControlItem>
      </SegmentedControl>
      {lives === 'chat' ? (
        <ChatConnect />
      ) : (
        <Form onSubmit={handleCreate}>
          <PaneLede>
            A job you run somewhere, on a schedule or when something happens. It gets its own token, reads
            everything here and writes when it has something for you. Nothing here talks back.
          </PaneLede>
          <AgentFormFields
            autoFocus={!isMobile && creating}
            name={newName}
            setName={setNewName}
            description={newDescription}
            setDescription={setNewDescription}
            scope={newScope}
            setScope={setNewScope}
            color={newColor}
            setColor={setNewColor}
            shape={newShape}
            setShape={setNewShape}
            defaults={{ color: AGENT_MARK_COLORS[(agents.length + 1) % AGENT_MARK_COLORS.length]!, shape: AGENT_MARK_SHAPES[agents.length % AGENT_MARK_SHAPES.length]! }}
            interval={newInterval}
            setInterval={setNewInterval}
            error={formError}
          />
          <FormActions>
            <Button type="submit" variant="primary" size="sm" disabled={!newName.trim() || action.isPending}>
              {action.isPending ? 'Creating…' : 'Create & issue token'}
            </Button>
          </FormActions>
        </Form>
      )}
    </PaneSection>
  ) : selected ? (
    <AgentInspector
      key={selected.id}
      agent={selected}
      busy={action.isPending}
      onSave={({ shape, ...patch }) => {
        setShapeOverride(selected.id, shape)
        action.mutate(
          { kind: 'patch', id: selected.id, ...patch },
          {
            onSuccess: () => toast({ message: 'Saved changes' }),
            onError: (err) => toast({ message: err.message }),
          },
        )
      }}
      onAskRotate={() => setConfirmState({ agent: selected, kind: 'rotate' })}
      onAskRevoke={() => setConfirmState({ agent: selected, kind: 'revoke' })}
    />
  ) : (
    <div className="ag-pane-empty">
      <PaneLede>Every scheduled agent is checking in on time.</PaneLede>
    </div>
  )

  return (
    <main className="ag-root">
      <PageHeader className="ag-bar">
        <PageHeaderLeading>
          <PageHeaderTitle>Agents</PageHeaderTitle>
          <PageHeaderMeta>
            {formatCount(agents.length)} total
            {quietCount > 0 ? ` · ${formatCount(quietCount)} quiet` : ''}
          </PageHeaderMeta>
        </PageHeaderLeading>

        <PageHeaderActions>
          <SegmentedControl
            aria-label="Filter agents"
            className="ag-desktop-filter"
            value={filter}
            onValueChange={(v) => {
              if (v === 'all' || v === 'quiet') setFilter(v)
            }}
          >
            <SegmentedControlItem value="all">
              All
            </SegmentedControlItem>
            <SegmentedControlItem value="quiet">
              Quiet{quietCount > 0 ? ` · ${formatCount(quietCount)}` : ''}
            </SegmentedControlItem>
          </SegmentedControl>

          <Button variant="primary" size="sm" className="ag-new-btn" onClick={() => openCreate()}>
            <Plus size={13} />
            <span>New agent</span>
          </Button>
        </PageHeaderActions>
      </PageHeader>

      <div className="lg-mobile-switch-wrap">
        <BaseSegmentedControl
          aria-label="Filter agents"
          className="lg-mobile-switch"
          value={filter}
          onValueChange={(v) => {
            if (v === 'all' || v === 'quiet') setFilter(v)
          }}
        >
          <SegmentedControlIndicator className="lg-mobile-switch-ind" />
          <BaseSegmentedControlItem value="all" className="lg-mobile-switch-item">
            All · {formatCount(agents.length)}
          </BaseSegmentedControlItem>
          <BaseSegmentedControlItem value="quiet" className="lg-mobile-switch-item">
            Quiet{quietCount > 0 ? ` · ${formatCount(quietCount)}` : ''}
          </BaseSegmentedControlItem>
        </BaseSegmentedControl>
      </div>

      <SplitPane>
        <SplitPaneList aria-label="Correspondents">
          {visible.length === 0 ? (
            <EmptyState
              action={
                filter === 'all' &&
                isMobile && (
                  <Button variant="primary" size="sm" onClick={() => openCreate()}>
                    <Plus size={13} />
                    <span>New agent</span>
                  </Button>
                )
              }
            >
              {filter === 'quiet'
                ? 'Every scheduled agent is checking in on time.'
                : 'No agents yet. An agent lives in a machine, with its own token, or in a chat app like Gemini. Everything it writes carries its name.'}
            </EmptyState>
          ) : (
            <List>
              {visible.map((a) => {
                const isSelected = !creating && selected?.id === a.id
                return (
                  <ListItem key={a.id}>
                    <ListRow
                      selected={isSelected || undefined}
                      data-quiet={a.quiet || undefined}
                      onClick={() => {
                        setCreating(false)
                        setMintedToken(null)
                        setSelectedId(a.id)
                        if (isMobile) setMobileDrawerOpen(true)
                      }}
                    >
                      <span className="ag-gutter-time" data-quiet={a.quiet || undefined}>
                        {a.quiet ? 'missed' : compactAgo(a.last_seen_at)}
                      </span>
                      <ListRowBody>
                        <ListRowTop>
                          <AgentMark {...agentMark(a)} size="sm" />
                          <ListRowTitle title={a.name} dir="auto">
                            {a.name}
                          </ListRowTitle>
                          {a.scope === 'read' && <span className="ag-scope-tag">read-only</span>}
                          {a.quiet && <Badge tone="needs" className="ag-status-tag">Missed run</Badge>}
                          <span className="ag-inline-seen" data-quiet={a.quiet || undefined}>
                            {a.quiet ? 'missed' : compactAgo(a.last_seen_at)}
                          </span>
                        </ListRowTop>
                        {a.description && (
                          <span className="ag-row-desc" dir="auto">
                            {a.description}
                          </span>
                        )}
                        <ListRowDescription>
                          {a.connected_app ?? cadenceLabel(a.expected_interval_minutes)} ·{' '}
                          {a.last_seen_at ? `last seen ${ago(a.last_seen_at)}` : 'never checked in'}
                        </ListRowDescription>
                      </ListRowBody>
                    </ListRow>
                  </ListItem>
                )
              })}
            </List>
          )}
        </SplitPaneList>

        <SplitPaneInspector aria-label="Agent details">
          {paneContent}
        </SplitPaneInspector>
      </SplitPane>

      {isMobile && (
        <Drawer
          side="bottom"
          open={mobileDrawerOpen}
          onOpenChange={(open) => {
            setMobileDrawerOpen(open)
            if (!open) setCreating(false)
          }}
        >
          <DrawerBackdrop />
          <DrawerContent initialFocus="content" className="ag-mobile-drawer">
            <DrawerHeader>
              <DrawerTitle title={selected?.name}>
                {mintedToken ? 'One-time token' : creating ? 'New agent' : selected?.name ?? 'Agent'}
              </DrawerTitle>
              <DrawerDescription className="visually-hidden">
                Configure correspondent settings and credentials
              </DrawerDescription>
              <DrawerCloseButton />
            </DrawerHeader>
            <DrawerBody>{paneContent}</DrawerBody>
          </DrawerContent>
        </Drawer>
      )}

      <AlertDialog open={!!confirmState} onOpenChange={(open) => !open && setConfirmState(null)}>
        <AlertDialogBackdrop />
        <AlertDialogContent>
          <AlertDialogTitle>
            {confirmState?.kind === 'revoke'
              ? `Revoke ${confirmState.agent.name}?`
              : `Rotate token for ${confirmState?.agent.name ?? ''}?`}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {confirmState?.kind === 'revoke' && confirmState.agent.connected_app
              ? `${confirmState.agent.connected_app} is disconnected immediately. Entries it already wrote stay in Sidenote.`
              : confirmState?.kind === 'revoke'
              ? 'Its token stops working immediately. Entries it already wrote stay in Sidenote.'
              : 'A new token is generated once and the current token stops working immediately.'}
          </AlertDialogDescription>
          <AlertDialogActions>
            <AlertDialogClose render={<Button variant="quiet" size="sm" />}>Cancel</AlertDialogClose>
            <AlertDialogClose
              value="confirm"
              render={
                confirmState?.kind === 'revoke' ? (
                  <Button size="sm" tone="danger" />
                ) : (
                  <Button size="sm" variant="primary" />
                )
              }
              onClick={handleConfirm}
            >
              {confirmState?.kind === 'revoke'
                ? confirmState.agent.connected_app
                  ? 'Disconnect and revoke'
                  : 'Revoke agent'
                : 'Generate new token'}
            </AlertDialogClose>
          </AlertDialogActions>
        </AlertDialogContent>
      </AlertDialog>
    </main>
  )
}

function AgentInspector({
  agent,
  busy,
  onSave,
  onAskRotate,
  onAskRevoke,
}: {
  agent: Agent
  busy: boolean
  onSave: (patch: {
    name?: string
    color?: string
    shape: AgentMarkShape
    description?: string
    scope?: AgentScope
    expected_interval_minutes?: number | null
  }) => void
  onAskRotate: () => void
  onAskRevoke: () => void
}) {
  const [name, setName] = useState(agent.name)
  const [description, setDescription] = useState(agent.description)
  const [scope, setScope] = useState<AgentScope>(agent.scope)
  const stored = agentMark(agent)
  const [color, setColor] = useState<AgentMarkColor>(stored.color)
  const [shape, setShape] = useState<AgentMarkShape>(stored.shape)
  const [interval, setInterval] = useState<number | null>(agent.expected_interval_minutes)

  useEffect(() => {
    setName(agent.name)
    setDescription(agent.description)
    setScope(agent.scope)
    setColor(stored.color)
    setShape(stored.shape)
    setInterval(agent.expected_interval_minutes)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agent])

  const dirty =
    name.trim() !== agent.name ||
    description.trim() !== agent.description ||
    scope !== agent.scope ||
    color !== stored.color ||
    shape !== stored.shape ||
    interval !== agent.expected_interval_minutes

  return (
    <PaneSection>
      <PaneHeader leading={<AgentMark color={stored.color} shape={stored.shape} size="md" />} fullTitle={agent.name} title={agent.name} actions={<Link to="/search" search={{ author: agent.name }} className="ag-link">
          View entries →
        </Link>} />

      <Group label="Status">
        <GroupRow title="State" value={agent.quiet ? 'Missed a run' : agent.last_seen_at ? 'Checking in' : 'Awaiting first post'} />
        <GroupRow title="Last seen" value={<span className="ag-num">{agent.last_seen_at ? ago(agent.last_seen_at) : 'never'}</span>} />
        {agent.connected_app && <GroupRow title="Lives in" value={<bdi>{agent.connected_app}</bdi>} />}
        <GroupRow title="Created" value={<span className="ag-num">{when(agent.created_at)}</span>} />
      </Group>

      <AgentScorecard agentId={agent.id} />

      <AgentPreferences agentId={agent.id} />

      <Form
        onSubmit={(e) => {
          e.preventDefault()
          if (!dirty || !name.trim() || busy) return
          onSave({
            name: name.trim(),
            description: description.trim(),
            scope,
            color: color === stored.color ? agent.color : AGENT_COLOR_HEX[color],
            shape,
            expected_interval_minutes: interval,
          })
        }}
      >
        <AgentFormFields
          name={name}
          setName={setName}
          description={description}
          setDescription={setDescription}
          scope={scope}
          setScope={setScope}
          color={color}
          setColor={setColor}
          shape={shape}
          setShape={setShape}
          defaults={{ color: agentColorName('', agent.id), shape: defaultAgentShape(agent.id) }}
          interval={interval}
          setInterval={setInterval}
          cadence={!agent.connected_app}
        />
        {dirty && (
          <FormActions className="reveal">
            <Button
              variant="quiet" size="sm"
              onClick={() => {
                setName(agent.name)
                setDescription(agent.description)
                setScope(agent.scope)
                setColor(stored.color)
                setShape(stored.shape)
                setInterval(agent.expected_interval_minutes)
              }}
            >
              Reset
            </Button>
            <Button type="submit" variant="primary" size="sm" disabled={!name.trim() || busy}>
              {busy ? 'Saving…' : 'Save changes'}
            </Button>
          </FormActions>
        )}
      </Form>

      <Group label="Credentials">
        {!agent.connected_app && <GroupRow title="Rotate token" onClick={onAskRotate} />}
        <GroupRow title={agent.connected_app ? 'Disconnect and revoke' : 'Revoke'} tone="danger" onClick={onAskRevoke} />
      </Group>
    </PaneSection>
  )
}

const pct = (part: number, whole: number) => (whole ? ` (${Math.round((part / whole) * 100)}%)` : '')

function AgentScorecard({ agentId }: { agentId: number }) {
  const { data: card, isError } = useScorecard(agentId)
  // No scorecard: no section and no divider, so the inspector never shows two hairlines.
  if (isError) return null
  // While it loads, hold the same five rows with dashes so the form below doesn't jump.
  const v = (n: number | undefined) => (card && n !== undefined ? formatCount(n) : '—')
  return (
    <div aria-busy={!card || undefined}>
      {card && card.filed === 0 && card.edits === 0 ? (
        <Group label="Last 30 days">
          <GroupRow title="Nothing filed or edited." />
        </Group>
      ) : (
        <Group label="Last 30 days">
          <GroupRow title="Filed" value={<span className="ag-num">{v(card?.filed)}</span>} />
          <GroupRow title="You opened" value={<span className="ag-num">{v(card?.opened)}{card && pct(card.opened, card.filed)}</span>} />
          <GroupRow title="Dismissed unopened" value={<span className="ag-num">{v(card?.dismissed_unopened)}</span>} />
          <GroupRow
            title="Urgent"
            value={
              <span className="ag-num">
                {v(card?.urgent)}
                {card && card.urgent_dismissed_unopened > 0 && ` · ${formatCount(card.urgent_dismissed_unopened)} dismissed unopened`}
              </span>
            }
          />
          <GroupRow
            title="Edits"
            value={
              <span className="ag-num">
                {v(card?.edits)}
                {card && card.reverted > 0 && ` · ${formatCount(card.reverted)} you reverted`}
              </span>
            }
          />
        </Group>
      )}
    </div>
  )
}

function AgentPreferences({ agentId }: { agentId: number }) {
  const { data } = useContextItems(false)
  const prefs = useMemo(
    () =>
      (data?.items ?? []).filter(
        (i) =>
          i.section === 'preference' &&
          !i.archived_at &&
          !i.lapsed &&
          (i.agent === null || i.agent.id === agentId),
      ),
    [data?.items, agentId],
  )
  return (
    <Group label="Working with me" footnote={prefs.length === 0 ? 'No preferences set for this agent yet.' : undefined}>
      {prefs.map((item) => (
        <GroupRow
          key={item.id}
          title={<span dir="auto">{item.title}</span>}
          value={item.agent ? 'this agent' : 'all agents'}
          render={<Link to="/context" search={{ item: item.id }} />}
        />
      ))}
      <GroupRow title="All context" render={<Link to="/context" />} />
    </Group>
  )
}

function AgentFormFields({
  name,
  setName,
  description,
  setDescription,
  scope,
  setScope,
  color,
  setColor,
  shape,
  setShape,
  defaults,
  interval,
  setInterval,
  error,
  autoFocus,
  cadence = true,
}: {
  cadence?: boolean
  name: string
  setName: (v: string) => void
  description: string
  setDescription: (v: string) => void
  scope: AgentScope
  setScope: (v: AgentScope) => void
  color: AgentMarkColor
  setColor: (v: AgentMarkColor) => void
  shape: AgentMarkShape
  setShape: (v: AgentMarkShape) => void
  defaults: { color: AgentMarkColor; shape: AgentMarkShape }
  interval: number | null
  setInterval: (v: number | null) => void
  error?: string | null
  autoFocus?: boolean
}) {
  const cadenceItems = useMemo(() => {
    const preset = CADENCE_PRESETS.find((o) => o.minutes === interval)
    if (preset || interval === null) return CADENCE_PRESETS
    return [
      ...CADENCE_PRESETS,
      { value: String(interval), label: `Every ${formatCount(interval)} min`, minutes: interval },
    ]
  }, [interval])

  const selectedCadenceValue = interval === null ? 'none' : String(interval)

  return (
    <>
      <Field invalid={!!error}>
        <FieldLabel>Name</FieldLabel>
        <Input
          autoFocus={autoFocus}
         
          value={name}
          autoCapitalize="off"
          spellCheck={false}
          placeholder="prod-monitor"
          onValueChange={(val) => setName(val.toLowerCase().replace(/\s+/g, '-'))}
        />
        {error && <FieldError match>{error}</FieldError>}
      </Field>

      <Field>
        <FieldLabel>Description</FieldLabel>
        <Input
         
          value={description}
          placeholder="Watches checkout latency"
          onValueChange={setDescription}
        />
      </Field>

      <AgentMarkPicker
        color={color}
        shape={shape}
        onColorChange={setColor}
        onShapeChange={setShape}
        onReset={() => {
          setColor(defaults.color)
          setShape(defaults.shape)
        }}
      />

      <Group footnote="Read only can read everything here and file nothing.">
        <GroupRow
          title="Access"
          control={
            <SegmentedControl
              aria-label="Access"
              value={scope}
              onValueChange={(v) => {
                if (v === 'write' || v === 'read') setScope(v)
              }}
            >
              <SegmentedControlItem value="write">Write</SegmentedControlItem>
              <SegmentedControlItem value="read">Read only</SegmentedControlItem>
            </SegmentedControl>
          }
        />
        {cadence && (
          <GroupRow
            title="Cadence"

            control={
              <Select
                items={cadenceItems.map((o) => ({ value: o.value, label: o.label }))}
                value={selectedCadenceValue}
                onValueChange={(next) => {
                  const match = cadenceItems.find((o) => o.value === next)
                  setInterval(match ? match.minutes : null)
                }}
              >
                <SelectTrigger aria-label="Expected cadence" className="ag-cadence" />
                <SelectContent>
                  {cadenceItems.map((o) => (
                    <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            }
          />
        )}
      </Group>
    </>
  )
}

const CHAT_APPS = [
  { name: 'Gemini', where: 'Add a custom connector in the Gemini app’s settings.' },
  { name: 'ChatGPT', where: 'Add a connector in settings, with developer mode on.' },
  { name: 'Claude', where: 'Add a custom connector in claude.ai’s settings.' },
]

function ChatConnect() {
  const url = `${window.location.origin}/mcp`
  const [copied, setCopied] = useState(false)
  const toast = useToast()

  return (
    <div className="ag-chat">
      <PaneLede>
        A chat app like Gemini connects itself over MCP. You approve it in Sidenote, it becomes an agent here, and it
        files what you ask it to in the chat.
      </PaneLede>
      <FieldGroup label="Connector URL">
        <div className="ag-chat-url">
          <code className="ag-token-code">{url}</code>
          <Button
            variant="primary" size="sm"
            onClick={() =>
              navigator.clipboard.writeText(url).then(
                () => setCopied(true),
                () => toast({ message: 'Clipboard copy failed — copy the URL manually.' }),
              )
            }
          >
            {copied ? 'Copied' : 'Copy URL'}
          </Button>
        </div>
      </FieldGroup>
      <ol className="ag-chat-steps">
        <li>Paste the URL as a custom connector in the chat app.</li>
        <li>It opens Sidenote to ask which agent it connects as. Keep the suggested name or pick an agent.</li>
        <li>It shows up in this list. Revoking it disconnects the app.</li>
      </ol>
      <PropertyList className="ag-chat-apps">
        {CHAT_APPS.map((app) => (
          <Property key={app.name} label={app.name}>{app.where}</Property>
        ))}
      </PropertyList>
    </div>
  )
}

function TokenRevealBlock({
  name,
  token,
  instructions,
  onDone,
}: {
  name: string
  token: string
  instructions: string
  onDone: () => void
}) {
  const [copied, setCopied] = useState<'token' | 'prompt' | null>(null)
  const toast = useToast()

  function copy(what: 'token' | 'prompt', text: string) {
    navigator.clipboard.writeText(text).then(
      () => setCopied(what),
      () => toast({ message: 'Clipboard copy failed — copy the token manually.' }),
    )
  }

  return (
    <section className="ag-token-strip" aria-live="polite">
      <div className="ag-token-head">
        <Eyebrow>One-time token · {name}</Eyebrow>
        <Button variant="quiet" onClick={onDone}>
          Done
        </Button>
      </div>
      <p className="ag-token-note">
        Shown once. Copy the setup instructions and paste them into the agent — they include this token,
        where Sidenote is, and the filing guide it follows.
      </p>
      <code className="ag-token-code">{token}</code>
      <div className="ag-token-actions">
        <Button variant="primary" size="sm" onClick={() => copy('prompt', instructions)}>
          {copied === 'prompt' ? 'Copied instructions' : 'Copy agent instructions'}
        </Button>
        <Button size="sm" onClick={() => copy('token', token)}>
          {copied === 'token' ? 'Copied token' : 'Copy token only'}
        </Button>
      </div>
    </section>
  )
}
