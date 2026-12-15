import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '@ui-sdk/react/alert-dialog'
import { Button as BaseButton } from '@ui-sdk/react/button'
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
  SegmentedControl as BaseSegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem as BaseSegmentedControlItem,
} from '@ui-sdk/react/segmented-control'
import { SegmentedControl, SegmentedControlItem } from '../design-system/primitives/SegmentedControl/SegmentedControl'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from '@ui-sdk/react/select'
import { Separator } from '@ui-sdk/react/separator'
import { useEffect, useMemo, useRef, useState } from 'react'

import { Check, Close, Plus } from '../components/Icons'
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

type Lives = 'machine' | 'chat'

export const Route = createFileRoute('/agents')({
  validateSearch: (search: Record<string, unknown>): { new?: Lives } =>
    search.new === 'machine' || search.new === 'chat' ? { new: search.new } : {},
  component: AgentsScreen,
})

const AGENT_COLORS = [
  { hex: '#2f5fa3', name: 'Cobalt' },
  { hex: '#2d7350', name: 'Pine' },
  { hex: '#6b5ba8', name: 'Iris' },
  { hex: '#9e5516', name: 'Ochre' },
  { hex: '#8a6d1f', name: 'Brass' },
  { hex: '#2f7f87', name: 'Teal' },
  { hex: '#a33f6b', name: 'Plum' },
] as const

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
  const [newColor, setNewColor] = useState<string>(AGENT_COLORS[0].hex)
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
    setNewColor(AGENT_COLORS[agents.length % AGENT_COLORS.length]!.hex)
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
        color: newColor,
        description: newDescription.trim(),
        scope: newScope,
        ...(newInterval ? { expected_interval_minutes: newInterval } : {}),
      },
      {
        onSuccess: (token) => {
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
    <div className="ag-pane-section">
      <div className="ag-pane-head">
        <div className="ag-pane-heading">
          <Eyebrow>New correspondent</Eyebrow>
          <h2 className="ag-pane-title">Create agent</h2>
        </div>
        {agents.length > 0 && (
          <Button variant="quiet" onClick={() => setCreating(false)}>
            Cancel
          </Button>
        )}
      </div>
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
        <form className="ag-form-stack" onSubmit={handleCreate}>
          <p className="ag-pane-lede">
            A job you run somewhere, on a schedule or when something happens. It gets its own token, reads
            everything here and writes when it has something for you. Nothing here talks back.
          </p>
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
            interval={newInterval}
            setInterval={setNewInterval}
            error={formError}
          />
          <div className="ag-pane-actions">
            <Button type="submit" variant="primary" size="sm" disabled={!newName.trim() || action.isPending}>
              {action.isPending ? 'Creating…' : 'Create & issue token'}
            </Button>
          </div>
        </form>
      )}
    </div>
  ) : selected ? (
    <AgentInspector
      key={selected.id}
      agent={selected}
      busy={action.isPending}
      onSave={(patch) => {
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
      <p className="ag-pane-lede">Every scheduled agent is checking in on time.</p>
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

      <div className="ag-split">
        <section className="ag-list-pane" aria-label="Correspondents">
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
                          <span className="dot" style={{ background: a.color }} aria-hidden="true" />
                          <ListRowTitle title={a.name} dir="auto">
                            {a.name}
                          </ListRowTitle>
                          {a.scope === 'read' && <span className="ag-scope-tag">read-only</span>}
                          {a.quiet && <span className="ag-status-tag" data-quiet>Missed run</span>}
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
        </section>

        <aside className="ag-inspector" aria-label="Agent details">
          {paneContent}
        </aside>
      </div>

      {isMobile && (
        <Drawer
          side="bottom"
          open={mobileDrawerOpen}
          onOpenChange={(open) => {
            setMobileDrawerOpen(open)
            if (!open) setCreating(false)
          }}
        >
          <DrawerBackdrop className="ag-drawer-backdrop" />
          <DrawerContent initialFocus="content" className="ag-mobile-drawer">
            <div className="ag-drawer-head">
              <DrawerTitle className="ag-drawer-title" title={selected?.name}>
                {mintedToken ? 'One-time token' : creating ? 'New agent' : selected?.name ?? 'Agent'}
              </DrawerTitle>
              <DrawerDescription className="visually-hidden">
                Configure correspondent settings and credentials
              </DrawerDescription>
              <DrawerClose render={<Button variant="quiet" iconOnly />} aria-label="Close">
                <Close size={15} />
              </DrawerClose>
            </div>
            <div className="ag-drawer-body">{paneContent}</div>
          </DrawerContent>
        </Drawer>
      )}

      <AlertDialog open={!!confirmState} onOpenChange={(open) => !open && setConfirmState(null)}>
        <AlertDialogBackdrop className="ui-dialog-backdrop" />
        <AlertDialogContent className="ag-alert-dialog">
          <AlertDialogTitle className="ag-dialog-title">
            {confirmState?.kind === 'revoke'
              ? `Revoke ${confirmState.agent.name}?`
              : `Rotate token for ${confirmState?.agent.name ?? ''}?`}
          </AlertDialogTitle>
          <AlertDialogDescription className="ag-dialog-desc">
            {confirmState?.kind === 'revoke' && confirmState.agent.connected_app
              ? `${confirmState.agent.connected_app} is disconnected immediately. Entries it already wrote stay in Sidenote.`
              : confirmState?.kind === 'revoke'
              ? 'Its token stops working immediately. Entries it already wrote stay in Sidenote.'
              : 'A new token is generated once and the current token stops working immediately.'}
          </AlertDialogDescription>
          <div className="ag-dialog-actions">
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
          </div>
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
  const [color, setColor] = useState(agent.color)
  const [interval, setInterval] = useState<number | null>(agent.expected_interval_minutes)

  useEffect(() => {
    setName(agent.name)
    setDescription(agent.description)
    setScope(agent.scope)
    setColor(agent.color)
    setInterval(agent.expected_interval_minutes)
  }, [agent])

  const dirty =
    name.trim() !== agent.name ||
    description.trim() !== agent.description ||
    scope !== agent.scope ||
    color !== agent.color ||
    interval !== agent.expected_interval_minutes

  return (
    <div className="ag-pane-section">
      <div className="ag-pane-head">
        <div className="ag-pane-ident">
          <span className="dot" style={{ background: agent.color }} aria-hidden="true" />
          <h2 className="ag-pane-title" title={agent.name} dir="auto">
            {agent.name}
          </h2>
        </div>
        <Link to="/search" search={{ author: agent.name }} className="ag-link">
          View entries →
        </Link>
      </div>

      <dl className="ag-kv-list">
        <div className="ag-kv">
          <dt>State</dt>
          <dd data-quiet={agent.quiet || undefined}>
            {agent.quiet ? 'Missed a run' : agent.last_seen_at ? 'Checking in' : 'Awaiting first post'}
          </dd>
        </div>
        <div className="ag-kv">
          <dt>Last seen</dt>
          <dd className="ag-num">{agent.last_seen_at ? ago(agent.last_seen_at) : 'never'}</dd>
        </div>
        {agent.connected_app && (
          <div className="ag-kv">
            <dt>Lives in</dt>
            <dd dir="auto">{agent.connected_app}</dd>
          </div>
        )}
        <div className="ag-kv">
          <dt>Created</dt>
          <dd className="ag-mono">{when(agent.created_at)}</dd>
        </div>
      </dl>

      <AgentScorecard agentId={agent.id} />

      <AgentPreferences agentId={agent.id} />

      <form
        className="ag-form-stack"
        onSubmit={(e) => {
          e.preventDefault()
          if (!dirty || !name.trim() || busy) return
          onSave({
            name: name.trim(),
            description: description.trim(),
            scope,
            color,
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
          interval={interval}
          setInterval={setInterval}
          cadence={!agent.connected_app}
        />
        {dirty && (
          <div className="ag-pane-actions reveal">
            <Button
              variant="quiet" size="sm"
              onClick={() => {
                setName(agent.name)
                setDescription(agent.description)
                setScope(agent.scope)
                setColor(agent.color)
                setInterval(agent.expected_interval_minutes)
              }}
            >
              Reset
            </Button>
            <Button type="submit" variant="primary" size="sm" disabled={!name.trim() || busy}>
              {busy ? 'Saving…' : 'Save changes'}
            </Button>
          </div>
        )}
      </form>

      <Separator className="lg-sep" />

      <div className="ag-danger-zone">
        <Eyebrow>Credentials</Eyebrow>
        <div className="ag-cred-actions">
          {!agent.connected_app && (
            <Button size="sm" onClick={onAskRotate}>
              Rotate token
            </Button>
          )}
          <Button variant="quiet" tone="danger" size="sm" onClick={onAskRevoke}>
            {agent.connected_app ? 'Disconnect and revoke' : 'Revoke'}
          </Button>
        </div>
      </div>
    </div>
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
    <>
      <Separator className="lg-sep" />
      <section className="ag-score" aria-labelledby={`score-${agentId}`} aria-busy={!card || undefined}>
        <Eyebrow render={<h3 />} id={`score-${agentId}`}>
          Last 30 days
        </Eyebrow>
        {card && card.filed === 0 && card.edits === 0 ? (
          <p className="ag-score-empty">Nothing filed or edited.</p>
        ) : (
          <dl className="ag-kv-list">
            <div className="ag-kv">
              <dt>Filed</dt>
              <dd className="ag-mono">{v(card?.filed)}</dd>
            </div>
            <div className="ag-kv">
              <dt>You opened</dt>
              <dd className="ag-mono">
                {v(card?.opened)}
                {card && pct(card.opened, card.filed)}
              </dd>
            </div>
            <div className="ag-kv">
              <dt>Dismissed unopened</dt>
              <dd className="ag-mono">{v(card?.dismissed_unopened)}</dd>
            </div>
            <div className="ag-kv">
              <dt>Urgent</dt>
              <dd className="ag-mono">
                {v(card?.urgent)}
                {card &&
                  card.urgent_dismissed_unopened > 0 &&
                  ` · ${formatCount(card.urgent_dismissed_unopened)} dismissed unopened`}
              </dd>
            </div>
            <div className="ag-kv">
              <dt>Edits</dt>
              <dd className="ag-mono">
                {v(card?.edits)}
                {card && card.reverted > 0 && ` · ${formatCount(card.reverted)} you reverted`}
              </dd>
            </div>
          </dl>
        )}
      </section>
    </>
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
    <>
      <Separator className="lg-sep" />
      <section className="ag-prefs" aria-labelledby={`prefs-${agentId}`}>
        <div className="ag-prefs-head">
          <Eyebrow render={<h3 />} id={`prefs-${agentId}`}>
            Working with me
          </Eyebrow>
          <Link to="/context" className="ag-link">
            Context →
          </Link>
        </div>
        {prefs.length === 0 ? (
          <p className="ag-score-empty">No preferences set for this agent yet.</p>
        ) : (
          <ul className="ag-prefs-list">
            {prefs.map((item) => (
              <li key={item.id} className="ag-prefs-item">
                <Link to="/context" search={{ item: item.id }} className="ag-prefs-link" dir="auto">
                  <span>{item.title}</span>
                  <span className="ag-prefs-scope">{item.agent ? 'this agent' : 'all agents'}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
      <Separator className="lg-sep" />
    </>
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
  color: string
  setColor: (v: string) => void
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
    <div className="ag-form-stack">
      <Field className="ag-field" invalid={!!error}>
        <FieldLabel className="ag-field-label">Name</FieldLabel>
        <Input
          autoFocus={autoFocus}
          className="ag-input"
          value={name}
          autoCapitalize="off"
          spellCheck={false}
          placeholder="prod-monitor"
          onValueChange={(val) => setName(val.toLowerCase().replace(/\s+/g, '-'))}
        />
        {error && <FieldError match>{error}</FieldError>}
      </Field>

      <Field className="ag-field">
        <FieldLabel className="ag-field-label">Description</FieldLabel>
        <Input
          className="ag-input"
          value={description}
          placeholder="Watches checkout latency"
          onValueChange={setDescription}
        />
      </Field>

      <div className="ag-field">
        <span className="ag-field-label">Access</span>
        <SegmentedControl
          aria-label="Access"
          value={scope}
          onValueChange={(v) => {
            if (v === 'write' || v === 'read') setScope(v)
          }}
        >
          <SegmentedControlItem value="write">
            Write
          </SegmentedControlItem>
          <SegmentedControlItem value="read">
            Read only
          </SegmentedControlItem>
        </SegmentedControl>
      </div>

      <div className="ag-field">
        <span className="ag-field-label">Colour</span>
        <div className="ag-swatches" role="group" aria-label="Agent colour">
          {AGENT_COLORS.map((c) => (
            <BaseButton
              key={c.hex}
              className="ag-swatch"
              style={{ background: c.hex }}
              aria-label={c.name}
              aria-pressed={c.hex === color}
              data-selected={c.hex === color || undefined}
              onClick={() => setColor(c.hex)}
            />
          ))}
        </div>
      </div>

      {cadence && (
        <Field className="ag-field">
          <FieldLabel className="ag-field-label">Expected cadence</FieldLabel>
          <Select
            items={cadenceItems.map((o) => ({ value: o.value, label: o.label }))}
            value={selectedCadenceValue}
            onValueChange={(next) => {
              const match = cadenceItems.find((o) => o.value === next)
              setInterval(match ? match.minutes : null)
            }}
            presentation="auto"
          >
            <SelectTrigger className="ag-select-trigger">
              <SelectValue />
            </SelectTrigger>
            <SelectContent side="bottom" align="start" sideOffset={4} className="ag-select-content">
              {cadenceItems.map((o) => (
                <SelectItem key={o.value} value={o.value} className="ag-select-item">
                  <span>{o.label}</span>
                  <SelectItemIndicator className="ag-select-check">
                    <Check size={12} />
                  </SelectItemIndicator>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      )}
    </div>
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
    <div className="ag-form-stack ag-chat">
      <p className="ag-pane-lede">
        A chat app like Gemini connects itself over MCP. You approve it in Sidenote, it becomes an agent here, and it
        files what you ask it to in the chat.
      </p>
      <div className="ag-field">
        <span className="ag-field-label">Connector URL</span>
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
      </div>
      <ol className="ag-chat-steps">
        <li>Paste the URL as a custom connector in the chat app.</li>
        <li>It opens Sidenote to ask which agent it connects as. Keep the suggested name or pick an agent.</li>
        <li>It shows up in this list. Revoking it disconnects the app.</li>
      </ol>
      <dl className="ag-kv-list ag-chat-apps">
        {CHAT_APPS.map((app) => (
          <div key={app.name} className="ag-kv">
            <dt>{app.name}</dt>
            <dd>{app.where}</dd>
          </div>
        ))}
      </dl>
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
