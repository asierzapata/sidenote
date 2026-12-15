import { createFileRoute, Link } from '@tanstack/react-router'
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
import { Field, FieldLabel } from '@ui-sdk/react/field'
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
import { Textarea } from '@ui-sdk/react/textarea'
import { useEffect, useMemo, useRef, useState } from 'react'

import { Check, Close, Plus } from '../components/Icons'
import { Prose } from '../components/Prose'
import { useToast } from '../components/Toast'
import type {
  Agent,
  ContextInput,
  ContextItem,
  ContextRevision,
  ContextSection,
  Observation,
  Verdict,
} from '../lib/api'
import { clearDraft, readDraft, writeDraft } from '../lib/drafts'
import { ago, dayDate, due, formatCount, relativeDay, shortDate, when } from '../lib/format'
import { PHONE } from '../lib/breakpoints'
import { useKeys } from '../lib/keyboard'
import {
  useAgents,
  useContextAction,
  useContextHistory,
  useContextItems,
  useContextPreview,
  useLabels,
  useVerdict,
} from '../lib/queries'
import { Eyebrow } from '../design-system/primitives/Eyebrow/Eyebrow'
import { PageHeader, PageHeaderActions, PageHeaderLeading, PageHeaderMeta, PageHeaderTitle } from '../design-system/patterns/PageHeader/PageHeader'
import { List, ListItem, ListRow, ListRowBody, ListRowDescription, ListRowTop } from '../design-system/patterns/ListRow/ListRow'

export const Route = createFileRoute('/context')({
  validateSearch: (search: Record<string, unknown>): { item?: number } => {
    const raw = Number(search.item)
    return Number.isInteger(raw) && raw > 0 ? { item: raw } : {}
  },
  component: ContextScreen,
})

interface SectionSpec {
  id: ContextSection
  title: string
  /** One line under the heading: what goes here. */
  hint: string
  /** A placeholder that shows the kind of line that belongs here. */
  example: string
  statuses?: { value: string; label: string; short: string }[]
  date?: 'Until' | 'Target'
  label?: boolean
  agent?: boolean
}

/** Same order as the server's: what changes fastest first. */
const NEW_DRAFT = 'context-new'

const SECTIONS: SectionSpec[] = [
  {
    id: 'now',
    title: 'Now',
    hint: 'What this stretch is about, and anything unusual',
    example: 'Projections demo on Thursday',
    date: 'Until',
  },
  {
    id: 'goal',
    title: 'Goals',
    hint: 'Outcomes you’re working towards',
    example: 'Ship Projections before leave in February',
    date: 'Target',
  },
  {
    id: 'project',
    title: 'Projects',
    hint: 'What you’re in, your role, how it’s going',
    example: 'Platform Initiative · tech lead',
    label: true,
    statuses: [
      { value: 'on_track', label: 'On track', short: 'on track' },
      { value: 'at_risk', label: 'At risk', short: 'at risk' },
      { value: 'off_track', label: 'Off track', short: 'off track' },
      { value: 'paused', label: 'Paused', short: 'paused' },
    ],
  },
  {
    id: 'person',
    title: 'People',
    hint: 'Who matters, and how to weigh their requests',
    example: 'Albert and Thais: their requests come first',
  },
  {
    id: 'radar',
    title: 'Radar',
    hint: 'Worries, opportunities, questions still open',
    example: 'Fabric’s migration stalls while I’m out',
    statuses: [
      { value: 'worry', label: 'Worry', short: 'worry' },
      { value: 'opportunity', label: 'Opportunity', short: 'opportunity' },
      { value: 'question', label: 'Question', short: 'question' },
    ],
  },
  {
    id: 'direction',
    title: 'Direction',
    hint: 'How you want things to move: principles, decisions, bets',
    example: 'New UI goes into components, never legacy views',
    statuses: [
      { value: 'principle', label: 'Principle', short: 'principle' },
      { value: 'decision', label: 'Decision', short: 'decision' },
      { value: 'bet', label: 'Bet', short: 'bet' },
    ],
  },
  {
    id: 'preference',
    title: 'Working with me',
    hint: 'How agents should work with you. They follow these',
    example: 'Skip coffee breaks in the brief',
    agent: true,
  },
]

const spec = (id: ContextSection) => SECTIONS.find((s) => s.id === id)!

const NO_LABEL = '__none__'
const ALL_AGENTS = '__all__'

function emptyInput(section: ContextSection): ContextInput {
  return { section, title: '', body: '', status: null, label: null, due_on: null, agent_id: null }
}

function inputOf(item: ContextItem): ContextInput {
  return {
    section: item.section,
    title: item.title,
    body: item.body,
    status: item.status,
    label: item.label,
    due_on: item.due_on,
    agent_id: item.agent?.id ?? null,
  }
}

/** Drops fields the section doesn't use, so a section change never sends something invalid. */
function fitSection(input: ContextInput): ContextInput {
  const s = spec(input.section)
  return {
    ...input,
    status: s.statuses?.some((o) => o.value === input.status) ? input.status : null,
    label: s.label ? input.label : null,
    due_on: s.date ? input.due_on : null,
    agent_id: s.agent ? input.agent_id : null,
  }
}

function sameInput(a: ContextInput, b: ContextInput) {
  return (
    a.section === b.section &&
    a.title.trim() === b.title.trim() &&
    a.body === b.body &&
    a.status === b.status &&
    a.label === b.label &&
    a.due_on === b.due_on &&
    a.agent_id === b.agent_id
  )
}

function compactAgo(iso: string) {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000)
  if (days < 1) return 'new'
  if (days < 14) return `${days}d`
  if (days < 70) return `${Math.floor(days / 7)}w`
  return `${Math.floor(days / 30)}mo`
}

/** The left gutter: the one fact that matters most for the item's section. */
function gutter(item: ContextItem): { text: string; tone?: 'strong' | 'needs' } {
  if (item.archived_at) return { text: 'archived' }
  if (item.lapsed) return { text: 'lapsed' }
  const s = spec(item.section)
  if (s.statuses && item.status) {
    const short = s.statuses.find((o) => o.value === item.status)?.short ?? item.status
    return { text: short, tone: item.status === 'at_risk' || item.status === 'off_track' ? 'strong' : undefined }
  }
  if (item.due_on && s.date === 'Until') return { text: `until ${relativeDay(dayDate(item.due_on))}` }
  if (item.due_on && s.date === 'Target') {
    const d = due(item.due_on)
    return { text: d.late ? 'overdue' : shortDate(item.due_on).split(', ')[1]!, tone: d.late ? 'strong' : undefined }
  }
  return { text: compactAgo(item.updated_at) }
}

function excerpt(body: string) {
  const line = body
    .split('\n')
    .map((l) => l.replace(/^[#>*\-\s]+/, '').trim())
    .find(Boolean)
  // Inline marks read as noise in a one-line excerpt: drop code ticks, bold and link targets.
  return (line ?? '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[`*]+/g, '')
}

type Sel = { kind: 'item' | 'obs'; id: number }

/** Observations shown in their section: not dismissed, not adopted (those sit in Archived). */
const inSection = (o: Observation) => o.verdict !== 'dismissed' && o.verdict !== 'adopted'

function ContextScreen() {
  const { item: searchItem } = Route.useSearch()
  const { data, isPending, error, refetch } = useContextItems(true)
  const { data: agents = [] } = useAgents()
  const action = useContextAction()
  const verdict = useVerdict()
  const toast = useToast()

  const [view, setView] = useState<'sheet' | 'agents'>('sheet')
  const [show, setShow] = useState<'all' | 'mine' | 'noticed'>('all')
  const [sel, setSel] = useState<Sel | null>(null)
  const [creating, setCreating] = useState<ContextSection | null>(() => readDraft<ContextInput>(NEW_DRAFT)?.section ?? null)
  const [showArchived, setShowArchived] = useState(false)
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

  const all = data?.items ?? []
  const observations = data?.observations ?? []
  const live = useMemo(() => all.filter((i) => !i.archived_at), [all])
  const archived = useMemo(() => all.filter((i) => i.archived_at), [all])
  const shown = useMemo(() => observations.filter(inSection), [observations])
  const retired = useMemo(() => observations.filter((o) => !inSection(o)), [observations])
  const staleCount = useMemo(() => live.filter((i) => i.stale && !i.lapsed).length, [live])
  const newCount = useMemo(() => observations.filter((o) => !o.verdict && !o.faded).length, [observations])

  const mineIn = (s: ContextSection) => (show === 'noticed' ? [] : live.filter((i) => i.section === s))
  const noticedIn = (s: ContextSection) => (show === 'mine' ? [] : shown.filter((o) => o.section === s))

  // Keyboard order: each section's lines, then what agents noticed there; then Archived when open.
  const rows = useMemo<Sel[]>(() => {
    const out: Sel[] = []
    for (const s of SECTIONS) {
      if (show !== 'noticed') for (const i of live) if (i.section === s.id) out.push({ kind: 'item', id: i.id })
      if (show !== 'mine') for (const o of shown) if (o.section === s.id) out.push({ kind: 'obs', id: o.id })
    }
    if (showArchived) {
      for (const i of archived) out.push({ kind: 'item', id: i.id })
      for (const o of retired) out.push({ kind: 'obs', id: o.id })
    }
    return out
  }, [live, shown, archived, retired, showArchived, show])

  const current = useMemo(() => {
    if (creating) return null
    const found = sel && rows.find((r) => r.kind === sel.kind && r.id === sel.id)
    return found ?? rows[0] ?? null
  }, [rows, sel, creating])
  const selected = current?.kind === 'item' ? (all.find((i) => i.id === current.id) ?? null) : null
  const selectedObs = current?.kind === 'obs' ? (observations.find((o) => o.id === current.id) ?? null) : null
  const isSelected = (kind: Sel['kind'], id: number) => current?.kind === kind && current.id === id

  useEffect(() => {
    if (!searchItem || isPending) return
    const target = all.find((i) => i.id === searchItem)
    if (!target) return
    setCreating(null)
    setView('sheet')
    setSel({ kind: 'item', id: target.id })
    if (target.archived_at) setShowArchived(true)
    if (isMobile) setDrawerOpen(true)
  }, [searchItem, isPending, all, isMobile])

  function select(next: Sel) {
    setCreating(null)
    setSel(next)
    if (next.kind === 'item' && archived.some((i) => i.id === next.id)) setShowArchived(true)
    if (next.kind === 'obs' && retired.some((o) => o.id === next.id)) setShowArchived(true)
    if (isMobile) setDrawerOpen(true)
  }

  function openCreate(section: ContextSection) {
    setView('sheet')
    setCreating(section)
    if (isMobile) setDrawerOpen(true)
  }

  useKeys({
    j: () => {
      if (view !== 'sheet' || rows.length === 0) return
      const idx = current ? rows.findIndex((r) => r.kind === current.kind && r.id === current.id) : -1
      const next = rows[Math.min(rows.length - 1, idx + 1)]
      if (next) select(next)
    },
    k: () => {
      if (view !== 'sheet' || rows.length === 0) return
      const idx = current ? rows.findIndex((r) => r.kind === current.kind && r.id === current.id) : 0
      const prev = rows[Math.max(0, idx - 1)]
      if (prev) select(prev)
    },
    n: () => openCreate(selected?.section ?? selectedObs?.section ?? 'now'),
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

  /** Swaps an item with its neighbour in the same section. */
  function move(item: ContextItem, dir: -1 | 1) {
    const siblings = live.filter((i) => i.section === item.section)
    const idx = siblings.findIndex((i) => i.id === item.id)
    const other = siblings[idx + dir]
    if (!other) return
    action.mutate({ kind: 'patch', id: item.id, patch: { position: other.position } })
    action.mutate({ kind: 'patch', id: other.id, patch: { position: item.position } })
  }

  const pane = creating ? (
    <ItemForm
      key={`new-${creating}`}
      mode="create"
      initial={emptyInput(creating)}
      draftKey={NEW_DRAFT}
      agents={agents}
      autoFocus={!isMobile}
      busy={action.isPending}
      onCancel={
        rows.length > 0
          ? () => {
              clearDraft(NEW_DRAFT)
              setCreating(null)
            }
          : undefined
      }
      onSubmit={(input) =>
        action.mutate(
          { kind: 'create', input },
          {
            onSuccess: (item) => {
              clearDraft(NEW_DRAFT)
              setCreating(null)
              setSel({ kind: 'item', id: item.id })
              toast({ message: `Added to ${spec(item.section).title}` })
            },
            onError: (err) => toast({ message: err.message }),
          },
        )
      }
    />
  ) : selectedObs ? (
    <ObservationInspector
      key={`obs-${selectedObs.id}`}
      observation={selectedObs}
      about={all.find((i) => i.id === selectedObs.about_item_id) ?? null}
      busy={verdict.isPending}
      onSelectItem={(id) => select({ kind: 'item', id })}
      onVerdict={(v, note, message) =>
        verdict.mutate(
          { id: selectedObs.id, verdict: v, note },
          { onSuccess: () => toast({ message }), onError: (err) => toast({ message: err.message }) },
        )
      }
    />
  ) : selected ? (
    <ItemInspector
      key={selected.id}
      item={selected}
      agents={agents}
      noticed={shown.filter((o) => o.about_item_id === selected.id)}
      onSelectObservation={(id) => select({ kind: 'obs', id })}
      busy={action.isPending}
      canMoveUp={live.filter((i) => i.section === selected.section)[0]?.id !== selected.id}
      canMoveDown={live.filter((i) => i.section === selected.section).at(-1)?.id !== selected.id}
      onMove={(dir) => move(selected, dir)}
      onPatch={(patch, message) =>
        action.mutate(
          { kind: 'patch', id: selected.id, patch },
          {
            onSuccess: () => message && toast({ message }),
            onError: (err) => toast({ message: err.message }),
          },
        )
      }
      onRestore={(revision) =>
        action.mutate(
          { kind: 'restore', revision },
          {
            onSuccess: () => toast({ message: 'Restored that version' }),
            onError: (err) => toast({ message: err.message }),
          },
        )
      }
    />
  ) : (
    <div className="ag-pane-empty">
      <Eyebrow>Context</Eyebrow>
      <p className="ag-pane-lede">
        Write down what you’re working on and thinking about. Every agent reads it before it writes to you, and uses it
        to decide what matters. What they notice about your work shows up here too, for you to confirm or correct.
      </p>
      <Button variant="primary" size="sm" onClick={() => openCreate('now')}>
        <Plus size={13} />
        <span>Start with Now</span>
      </Button>
    </div>
  )

  const pickView = (v: string | null) => {
    if (v === 'sheet' || v === 'agents') setView(v)
  }
  const views = [
    { value: 'sheet', label: 'Sheet' },
    { value: 'agents', label: 'As agents read it' },
  ]

  const meta = [
    data?.updated_at ? `Changed ${ago(data.updated_at)}` : 'Nothing written yet',
    staleCount > 0 ? `${formatCount(staleCount)} stale` : null,
    newCount > 0 ? `${formatCount(newCount)} new ${newCount === 1 ? 'observation' : 'observations'}` : null,
  ].filter(Boolean)

  return (
    <main className="ag-root cx-root">
      <PageHeader className="ag-bar">
        <PageHeaderLeading>
          <PageHeaderTitle>Context</PageHeaderTitle>
          <PageHeaderMeta>{meta.join(' · ')}</PageHeaderMeta>
        </PageHeaderLeading>
        <PageHeaderActions>
          {view === 'sheet' && (
            <SegmentedControl
              aria-label="Show"
              className="cx-show"
              value={show}
              onValueChange={(v) => {
                if (v === 'all' || v === 'mine' || v === 'noticed') setShow(v)
              }}
            >
              <SegmentedControlItem value="all">
                All
              </SegmentedControlItem>
              <SegmentedControlItem value="mine">
                Mine
              </SegmentedControlItem>
              <SegmentedControlItem value="noticed">
                Noticed{newCount > 0 ? ` · ${formatCount(newCount)}` : ''}
              </SegmentedControlItem>
            </SegmentedControl>
          )}
          <SegmentedControl aria-label="View" className="ag-desktop-filter" value={view} onValueChange={pickView}>
            {views.map((v) => (
              <SegmentedControlItem key={v.value} value={v.value}>
                {v.label}
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
          <Button
            variant="primary" size="sm" className="ag-new-btn"
            onClick={() => openCreate(selected?.section ?? selectedObs?.section ?? 'now')}
          >
            <Plus size={13} />
            <span>New</span>
          </Button>
        </PageHeaderActions>
      </PageHeader>

      <div className="lg-mobile-switch-wrap">
        <BaseSegmentedControl aria-label="View" className="lg-mobile-switch" value={view} onValueChange={pickView}>
          <SegmentedControlIndicator className="lg-mobile-switch-ind" />
          {views.map((v) => (
            <BaseSegmentedControlItem key={v.value} value={v.value} className="lg-mobile-switch-item">
              {v.label}
            </BaseSegmentedControlItem>
          ))}
        </BaseSegmentedControl>
      </div>

      {view === 'agents' ? (
        <AgentsPreview agents={agents} />
      ) : (
        <div className="ag-split">
          <section className="ag-list-pane" aria-label="Context">
            {SECTIONS.map((s) => {
              const items = mineIn(s.id)
              const noticed = noticedIn(s.id)
              if (show === 'noticed' && noticed.length === 0) return null
              return (
                <section key={s.id} className="cx-section" aria-labelledby={`cx-${s.id}`}>
                  <header className="cx-sec-head">
                    <Eyebrow render={<h2 />} tone="primary" id={`cx-${s.id}`} className="cx-sec-title">
                      {s.title}
                    </Eyebrow>
                    <span className="cx-sec-hint">{s.hint}</span>
                    <Button variant="quiet" className="cx-sec-add" aria-label={`Add to ${s.title}`} onClick={() => openCreate(s.id)}>
                      <Plus size={12} />
                      <span>Add</span>
                    </Button>
                  </header>
                  {items.length === 0 && noticed.length === 0 ? (
                    <BaseButton className="cx-blank" onClick={() => openCreate(s.id)}>
                      <span className="cx-blank-eg">e.g.</span> {s.example}
                    </BaseButton>
                  ) : (
                    <List>
                      {items.map((item) => (
                        <Row
                          key={`i${item.id}`}
                          item={item}
                          selected={isSelected('item', item.id)}
                          onSelect={() => select({ kind: 'item', id: item.id })}
                        />
                      ))}
                      {noticed.map((o) => (
                        <ObservationRow
                          key={`o${o.id}`}
                          observation={o}
                          selected={isSelected('obs', o.id)}
                          onSelect={() => select({ kind: 'obs', id: o.id })}
                        />
                      ))}
                    </List>
                  )}
                </section>
              )
            })}

            {(archived.length > 0 || retired.length > 0) && show !== 'noticed' && (
              <section className="cx-section cx-archived" aria-label="Archived">
                <header className="cx-sec-head">
                  <Eyebrow render={<h2 />} tone="primary" className="cx-sec-title">Archived</Eyebrow>
                  <span className="cx-sec-hint">Done, dismissed or adopted. Agents don’t read these as context</span>
                  <Button variant="quiet" className="cx-sec-add" onClick={() => setShowArchived((v) => !v)}>
                    {showArchived ? 'Hide' : `Show ${formatCount(archived.length + retired.length)}`}
                  </Button>
                </header>
                {showArchived && (
                  <List>
                    {archived.map((item) => (
                      <Row
                        key={`i${item.id}`}
                        item={item}
                        selected={isSelected('item', item.id)}
                        onSelect={() => select({ kind: 'item', id: item.id })}
                      />
                    ))}
                    {retired.map((o) => (
                      <ObservationRow
                        key={`o${o.id}`}
                        observation={o}
                        selected={isSelected('obs', o.id)}
                        onSelect={() => select({ kind: 'obs', id: o.id })}
                      />
                    ))}
                  </List>
                )}
              </section>
            )}
          </section>

          <aside className="ag-inspector" aria-label="Context item">
            {pane}
          </aside>
        </div>
      )}

      {isMobile && (
        <Drawer
          side="bottom"
          open={drawerOpen}
          onOpenChange={(open) => {
            setDrawerOpen(open)
            if (!open) setCreating(null)
          }}
        >
          <DrawerBackdrop className="ag-drawer-backdrop" />
          <DrawerContent initialFocus="content" className="ag-mobile-drawer">
            <div className="ag-drawer-head">
              <DrawerTitle className="ag-drawer-title">
                {creating
                  ? `Add to ${spec(creating).title}`
                  : selectedObs
                    ? `Noticed by ${selectedObs.agent.name}`
                    : selected
                      ? spec(selected.section).title
                      : 'Context'}
              </DrawerTitle>
              <DrawerDescription className="visually-hidden">Edit what your agents know about your work</DrawerDescription>
              <DrawerClose render={<Button variant="quiet" iconOnly />} aria-label="Close">
                <Close size={15} />
              </DrawerClose>
            </div>
            <div className="ag-drawer-body">{pane}</div>
          </DrawerContent>
        </Drawer>
      )}
    </main>
  )
}

/** The gutter for what an agent noticed: my verdict, or how often it's been seen. */
function observationGutter(o: Observation): { text: string; tone?: 'strong' | 'needs' } {
  if (o.verdict === 'confirmed') return { text: 'confirmed' }
  if (o.verdict === 'corrected') return { text: 'corrected', tone: 'strong' }
  if (o.verdict === 'dismissed') return { text: 'dismissed' }
  if (o.verdict === 'adopted') return { text: 'adopted' }
  if (o.faded) return { text: 'faded' }
  return { text: `seen ${o.seen_count}×` }
}

function ObservationRow({
  observation: o,
  selected,
  onSelect,
}: {
  observation: Observation
  selected: boolean
  onSelect: () => void
}) {
  const g = observationGutter(o)
  const sub = o.verdict === 'corrected' && o.verdict_note ? `You: ${o.verdict_note}` : excerpt(o.body)
  return (
    <ListItem>
      <ListRow
        className="cx-row cx-obs-row"
        selected={selected || undefined}
        data-verdict={o.verdict ?? 'open'}
        data-dim={o.faded || o.verdict === 'dismissed' || o.verdict === 'adopted' ? '' : undefined}
        onClick={onSelect}
      >
        <span className="ag-gutter-time cx-gutter" data-tone={g.tone}>
          {g.text}
        </span>
        <ListRowBody>
          <ListRowTop>
            <span className="cx-row-title cx-obs-title" dir="auto">
              {o.title}
            </span>
            <span className="ag-inline-seen cx-inline-gutter" data-tone={g.tone}>
              {g.text}
            </span>
          </ListRowTop>
          <ListRowDescription className="cx-row-sub">
            <span className="cx-agent">
              <span className="dot" style={{ background: o.agent.color }} aria-hidden="true" />
              {o.agent.name} noticed
            </span>
            {sub && <span className="cx-row-excerpt">{sub}</span>}
          </ListRowDescription>
        </ListRowBody>
      </ListRow>
    </ListItem>
  )
}

const VERDICT_LINES: Record<Verdict, string> = {
  confirmed: 'You confirmed this. Agents treat it as nearly as strong as your own lines.',
  corrected: 'You corrected this. Agents read your correction and won’t assert it again.',
  dismissed: 'You dismissed this. Agents won’t repeat it.',
  adopted: 'You adopted this into your own Context.',
}

function ObservationInspector({
  observation: o,
  about,
  busy,
  onSelectItem,
  onVerdict,
}: {
  observation: Observation
  about: ContextItem | null
  busy: boolean
  onSelectItem: (id: number) => void
  onVerdict: (verdict: Verdict | 'none', note: string | undefined, message: string) => void
}) {
  const [correcting, setCorrecting] = useState(false)
  const [note, setNote] = useState('')

  return (
    <div className="ag-pane-section">
      <div className="cx-pane-meta">
        <Eyebrow>Noticed · {spec(o.section).title}</Eyebrow>
        <span className="cx-pane-when">
          seen {o.seen_count}× · last {ago(o.last_seen_at)}
        </span>
      </div>

      <div className="cx-obs-head">
        <span className="cx-agent">
          <span className="dot" style={{ background: o.agent.color }} aria-hidden="true" />
          {o.agent.name}
        </span>
        <h2 className="cx-obs-claim" dir="auto">
          {o.title}
        </h2>
        <span className="cx-review-sub">First noticed {when(o.created_at)}</span>
      </div>

      {o.body.trim() && <Prose html={o.body_html} className="cx-obs-prose" />}

      {about && (
        <BaseButton className="cx-about" onClick={() => onSelectItem(about.id)}>
          <Eyebrow>About your line</Eyebrow>
          <span className="cx-about-title" dir="auto">
            {about.title}
          </span>
        </BaseButton>
      )}

      {o.faded && !o.verdict && (
        <p className="cx-notice">
          No agent has noticed this for a month, so agents no longer read it. Confirm it to keep it.
        </p>
      )}

      <Separator className="lg-sep" />

      {o.verdict ? (
        <div className="cx-verdict">
          <p className="cx-verdict-line">{VERDICT_LINES[o.verdict]}</p>
          {o.verdict === 'corrected' && o.verdict_note && (
            <blockquote className="cx-verdict-note" dir="auto">
              {o.verdict_note}
            </blockquote>
          )}
          <div className="cx-actions">
            {o.verdict === 'adopted' && o.adopted_item_id && (
              <Button size="sm" onClick={() => onSelectItem(o.adopted_item_id!)}>
                Open your line
              </Button>
            )}
            <Button
              variant="quiet" size="sm"
              disabled={busy}
              onClick={() =>
                onVerdict(
                  'none',
                  undefined,
                  o.verdict === 'adopted' ? 'Back to unreviewed. Your line stays' : 'Back to unreviewed',
                )
              }
            >
              Undo
            </Button>
          </div>
        </div>
      ) : correcting ? (
        <form
          className="ag-form-stack"
          onSubmit={(e) => {
            e.preventDefault()
            if (!note.trim() || busy) return
            onVerdict('corrected', note.trim(), 'Corrected. Agents will read what you wrote')
          }}
        >
          <Field className="ag-field">
            <FieldLabel className="ag-field-label">What’s actually true?</FieldLabel>
            <Textarea
              autoFocus
              className="ag-input cx-body-input"
              rows={2}
              autoResize
              value={note}
              placeholder="Fabric reviews are a favour to Diana, not my project"
              onValueChange={setNote}
              submitShortcut="mod+enter"
            />
          </Field>
          <div className="ag-pane-actions">
            <Button variant="quiet" size="sm" onClick={() => setCorrecting(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" disabled={!note.trim() || busy}>
              Save correction
            </Button>
          </div>
        </form>
      ) : (
        <div className="cx-verdict">
          <Eyebrow>Is this right?</Eyebrow>
          <div className="cx-actions">
            <Button
              variant="primary" size="sm"
              disabled={busy}
              onClick={() => onVerdict('confirmed', undefined, 'Confirmed')}
            >
              <Check size={12} />
              <span>Confirm</span>
            </Button>
            <Button size="sm" disabled={busy} onClick={() => setCorrecting(true)}>
              Correct…
            </Button>
            <Button
              size="sm"
              disabled={busy}
              onClick={() => onVerdict('adopted', undefined, `Added to ${spec(o.section).title} as your own line`)}
            >
              Adopt as mine
            </Button>
            <Button
              variant="quiet" size="sm" className="cx-archive"
              disabled={busy}
              onClick={() => onVerdict('dismissed', undefined, 'Dismissed. Agents won’t repeat it')}
            >
              Dismiss
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

function Row({ item, selected, onSelect }: { item: ContextItem; selected: boolean; onSelect: () => void }) {
  const g = gutter(item)
  const sub = [
    item.label ? `#${item.label}` : null,
    excerpt(item.body) || null,
  ].filter(Boolean)
  const flagged = item.stale && !item.lapsed && !item.archived_at
  return (
    <ListItem>
      <ListRow
        className="cx-row"
        selected={selected || undefined}
        data-dim={item.lapsed || item.archived_at ? '' : undefined}
        onClick={onSelect}
      >
        <span className="ag-gutter-time cx-gutter" data-tone={g.tone}>
          {g.text}
        </span>
        <ListRowBody>
          <ListRowTop>
            <span className="cx-row-title" dir="auto">
              {item.title}
            </span>
            <span className="ag-inline-seen cx-inline-gutter" data-tone={g.tone}>
              {g.text}
            </span>
          </ListRowTop>
          {(sub.length > 0 || item.agent || flagged) && (
            <ListRowDescription className="cx-row-sub">
              {flagged && <span className="cx-stale">Stale</span>}
              {item.agent && (
                <span className="cx-agent">
                  <span className="dot" style={{ background: item.agent.color }} aria-hidden="true" />
                  only {item.agent.name}
                </span>
              )}
              {sub.length > 0 && <span className="cx-row-excerpt">{sub.join(' · ')}</span>}
            </ListRowDescription>
          )}
        </ListRowBody>
      </ListRow>
    </ListItem>
  )
}

function ItemInspector({
  item,
  agents,
  noticed,
  onSelectObservation,
  busy,
  canMoveUp,
  canMoveDown,
  onMove,
  onPatch,
  onRestore,
}: {
  item: ContextItem
  agents: Agent[]
  noticed: Observation[]
  onSelectObservation: (id: number) => void
  busy: boolean
  canMoveUp: boolean
  canMoveDown: boolean
  onMove: (dir: -1 | 1) => void
  onPatch: (patch: Partial<ContextInput> & { archived?: boolean; reviewed?: boolean }, message?: string) => void
  onRestore: (revision: number) => void
}) {
  const s = spec(item.section)
  return (
    <div className="ag-pane-section">
      <div className="cx-pane-meta">
        <Eyebrow>{s.title}</Eyebrow>
        <span className="cx-pane-when">
          {item.archived_at ? `Archived ${ago(item.archived_at)}` : `Changed ${ago(item.updated_at)}`}
        </span>
      </div>

      {item.lapsed && !item.archived_at && (
        <p className="cx-notice">
          Its “until” day has passed, so agents no longer read it. Archive it, or move the date if it still holds.
        </p>
      )}

      <ItemForm
        mode="edit"
        initial={inputOf(item)}
        draftKey={`context-edit.${item.id}`}
        agents={agents}
        busy={busy}
        onSubmit={(input) => onPatch(input, 'Saved')}
      />

      <Separator className="lg-sep" />

      {!item.archived_at && (
        <div className="cx-review" data-stale={item.stale || undefined}>
          <div className="cx-review-text">
            <span className="cx-review-head">{item.stale ? 'Is this still true?' : 'Up to date'}</span>
            <span className="cx-review-sub">Confirmed {ago(item.reviewed_at)}</span>
          </div>
          <Button
            size="sm"
            disabled={busy}
            onClick={() => onPatch({ reviewed: true }, 'Marked as still true')}
          >
            <Check size={12} />
            <span>Still true</span>
          </Button>
        </div>
      )}

      <div className="cx-actions">
        {!item.archived_at && (
          <>
            <Button variant="quiet" size="sm" disabled={!canMoveUp || busy} onClick={() => onMove(-1)}>
              Move up
            </Button>
            <Button variant="quiet" size="sm" disabled={!canMoveDown || busy} onClick={() => onMove(1)}>
              Move down
            </Button>
          </>
        )}
        <Button
          variant="quiet" size="sm" className="cx-archive"
          disabled={busy}
          onClick={() =>
            onPatch(
              { archived: !item.archived_at },
              item.archived_at ? `Back in ${s.title}` : 'Archived. Agents won’t read it',
            )
          }
        >
          {item.archived_at ? 'Unarchive' : 'Archive'}
        </Button>
      </div>

      {noticed.length > 0 && (
        <>
          <Separator className="lg-sep" />
          <section className="cx-history" aria-label="What agents noticed about this">
            <Eyebrow>What agents noticed about this</Eyebrow>
            <ul className="cx-noticed-list">
              {noticed.map((o) => (
                <li key={o.id}>
                  <BaseButton className="cx-noticed" onClick={() => onSelectObservation(o.id)}>
                    <span className="dot" style={{ background: o.agent.color }} aria-hidden="true" />
                    <span className="cx-noticed-title" dir="auto">
                      {o.title}
                    </span>
                    <span className="cx-noticed-meta">{o.verdict ?? `seen ${o.seen_count}×`}</span>
                  </BaseButton>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}

      <Separator className="lg-sep" />

      <History item={item} onRestore={onRestore} busy={busy} />
    </div>
  )
}

const ACTION_WORDS: Record<ContextRevision['action'], string> = {
  created: 'Written',
  edited: 'Edited',
  reviewed: 'Confirmed',
  archived: 'Archived',
  unarchived: 'Unarchived',
  reverted: 'Restored',
}

function History({ item, onRestore, busy }: { item: ContextItem; onRestore: (id: number) => void; busy: boolean }) {
  const { data: revisions = [] } = useContextHistory(item.id)
  const [all, setAll] = useState(false)
  // The newest revision with content is what the item says now; older ones can be restored.
  const currentId = revisions.find((r) => r.action !== 'reviewed' && r.action !== 'archived' && r.action !== 'unarchived')?.id
  const shown = all ? revisions : revisions.slice(0, 5)
  if (revisions.length === 0) return null
  return (
    <section className="cx-history" aria-label="History">
      <Eyebrow>History</Eyebrow>
      <ol className="cx-history-list">
        {shown.map((r) => {
          const restorable =
            r.id !== currentId && r.action !== 'reviewed' && r.action !== 'archived' && r.action !== 'unarchived'
          const changed = restorable && r.title !== item.title
          return (
            <li key={r.id} className="cx-history-row">
              <span className="cx-history-when">{when(r.at)}</span>
              <span className="cx-history-what">
                <span className="cx-history-action">{ACTION_WORDS[r.action]}</span>
                {changed && (
                  <span className="cx-history-title" dir="auto">
                    “{r.title}”
                  </span>
                )}
              </span>
              {restorable && (
                <Button variant="quiet" disabled={busy} onClick={() => onRestore(r.id)}>
                  Restore
                </Button>
              )}
            </li>
          )
        })}
      </ol>
      {revisions.length > 5 && (
        <Button variant="quiet" className="cx-history-more" onClick={() => setAll((v) => !v)}>
          {all ? 'Show less' : `Show all ${formatCount(revisions.length)}`}
        </Button>
      )}
    </section>
  )
}

function ItemForm({
  mode,
  initial,
  draftKey,
  agents,
  busy,
  autoFocus,
  onSubmit,
  onCancel,
}: {
  mode: 'create' | 'edit'
  initial: ContextInput
  draftKey: string
  agents: Agent[]
  busy: boolean
  autoFocus?: boolean
  onSubmit: (input: ContextInput) => void
  onCancel?: () => void
}) {
  const [draft, setDraft] = useState(() => {
    const saved = readDraft<ContextInput>(draftKey)
    return saved ? fitSection({ ...initial, ...saved }) : initial
  })
  const { data: labels = [] } = useLabels()
  const first = useRef(true)

  // A save or a restore changes the item underneath; show what it says now.
  useEffect(() => {
    if (first.current) return void (first.current = false)
    setDraft(initial)
  }, [initial.section, initial.title, initial.body, initial.status, initial.label, initial.due_on, initial.agent_id]) // eslint-disable-line react-hooks/exhaustive-deps

  const s = spec(draft.section)
  const dirty = !sameInput(draft, initial)

  useEffect(() => {
    const touched = mode === 'create' ? !!(draft.title.trim() || draft.body.trim()) : dirty
    if (touched) writeDraft(draftKey, draft)
    else clearDraft(draftKey)
  }, [draft, dirty, mode, draftKey])
  const valid = draft.title.trim().length > 0
  const set = (patch: Partial<ContextInput>) => setDraft((d) => fitSection({ ...d, ...patch }))

  function submit() {
    if (!valid || busy || (mode === 'edit' && !dirty)) return
    onSubmit({ ...draft, title: draft.title.trim() })
  }

  const labelItems = useMemo(() => {
    const names = labels.map((l) => l.name)
    if (draft.label && !names.includes(draft.label)) names.push(draft.label)
    return [{ value: NO_LABEL, label: 'No label' }, ...names.map((n) => ({ value: n, label: `#${n}` }))]
  }, [labels, draft.label])

  const agentItems = useMemo(
    () => [{ value: ALL_AGENTS, label: 'Every agent' }, ...agents.map((a) => ({ value: String(a.id), label: a.name }))],
    [agents],
  )

  return (
    <form
      className="ag-form-stack cx-form"
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
          e.preventDefault()
          submit()
        }
      }}
    >
      {mode === 'create' && (
        <div className="ag-pane-head">
          <div className="ag-pane-heading">
            <Eyebrow>New line</Eyebrow>
            <h2 className="ag-pane-title">{s.title}</h2>
          </div>
          {onCancel && (
            <Button variant="quiet" onClick={onCancel}>
              Cancel
            </Button>
          )}
        </div>
      )}
      {mode === 'create' && <p className="ag-pane-lede">{s.hint}.</p>}

      <Field className="ag-field">
        <FieldLabel className="ag-field-label">In a line</FieldLabel>
        <Textarea
          autoFocus={autoFocus}
          className="ag-input cx-title-input"
          rows={1}
          autoResize
          value={draft.title}
          placeholder={s.example}
          onValueChange={(v) => set({ title: v.replace(/\n/g, ' ') })}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
              e.preventDefault()
              submit()
            }
          }}
        />
      </Field>

      {s.statuses && (
        <div className="ag-field">
          <span className="ag-field-label">{draft.section === 'project' ? 'Health' : 'Kind'}</span>
          <SegmentedControl
            aria-label={draft.section === 'project' ? 'Health' : 'Kind'}
            className="cx-status-seg"
            value={draft.status ?? ''}
            onValueChange={(v) => set({ status: v ? String(v) : null })}
          >
            {s.statuses.map((o) => (
              <SegmentedControlItem key={o.value} value={o.value}>
                {o.label}
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
        </div>
      )}

      {(s.date || s.label || s.agent) && (
        <div className="cx-field-row">
          {s.date && (
            <Field className="ag-field">
              <FieldLabel className="ag-field-label">{s.date}</FieldLabel>
              <Input
                type="date"
                className="ag-input cx-date"
                value={draft.due_on ?? ''}
                onValueChange={(v) => set({ due_on: v || null })}
              />
            </Field>
          )}
          {s.label && (
            <Field className="ag-field">
              <FieldLabel className="ag-field-label">Label</FieldLabel>
              <Picker
                items={labelItems}
                value={draft.label ?? NO_LABEL}
                onChange={(v) => set({ label: v === NO_LABEL ? null : v })}
              />
            </Field>
          )}
          {s.agent && (
            <Field className="ag-field">
              <FieldLabel className="ag-field-label">For</FieldLabel>
              <Picker
                items={agentItems}
                value={draft.agent_id ? String(draft.agent_id) : ALL_AGENTS}
                onChange={(v) => set({ agent_id: v === ALL_AGENTS ? null : Number(v) })}
              />
            </Field>
          )}
        </div>
      )}

      <Field className="ag-field">
        <FieldLabel className="ag-field-label">Why, and what else agents should know</FieldLabel>
        <Textarea
          className="ag-input cx-body-input"
          rows={3}
          autoResize
          value={draft.body}
          placeholder="Optional. Markdown works."
          onValueChange={(v) => set({ body: v })}
        />
      </Field>

      {mode === 'edit' && (
        <Field className="ag-field">
          <FieldLabel className="ag-field-label">Section</FieldLabel>
          <Picker
            items={SECTIONS.map((o) => ({ value: o.id, label: o.title }))}
            value={draft.section}
            onChange={(v) => set({ section: v as ContextSection })}
          />
        </Field>
      )}

      {(mode === 'create' || dirty) && (
        <div className={mode === 'edit' ? 'ag-pane-actions reveal' : 'ag-pane-actions'}>
          {mode === 'edit' && (
            <Button variant="quiet" size="sm" onClick={() => setDraft(initial)}>
              Reset
            </Button>
          )}
          <Button type="submit" variant="primary" size="sm" disabled={!valid || busy}>
            {busy ? 'Saving…' : mode === 'create' ? 'Add' : 'Save'}
          </Button>
        </div>
      )}
    </form>
  )
}

function Picker({
  items,
  value,
  onChange,
}: {
  items: { value: string; label: string }[]
  value: string
  onChange: (value: string) => void
}) {
  return (
    <Select items={items} value={value} onValueChange={(v) => v != null && onChange(String(v))} presentation="auto">
      <SelectTrigger className="ag-select-trigger">
        <SelectValue />
      </SelectTrigger>
      <SelectContent side="bottom" align="start" sideOffset={4} className="ag-select-content">
        {items.map((o) => (
          <SelectItem key={o.value} value={o.value} className="ag-select-item">
            <span>{o.label}</span>
            <SelectItemIndicator className="ag-select-check">
              <Check size={12} />
            </SelectItemIndicator>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** Exactly what an agent puts in its prompt, for every agent or one of them. */
function AgentsPreview({ agents }: { agents: Agent[] }) {
  const [agent, setAgent] = useState<number | null>(null)
  const { data, isPending } = useContextPreview(agent, true)
  const toast = useToast()
  const items = [{ value: ALL_AGENTS, label: 'Every agent' }, ...agents.map((a) => ({ value: String(a.id), label: a.name }))]

  return (
    <div className="cx-preview">
      <div className="cx-preview-bar">
        <Eyebrow>Reading as</Eyebrow>
        <div className="cx-preview-picker">
          <Picker
            items={items}
            value={agent ? String(agent) : ALL_AGENTS}
            onChange={(v) => setAgent(v === ALL_AGENTS ? null : Number(v))}
          />
        </div>
        <span className="cx-preview-help">
          Agents get this from <code>GET /api/v1/context.md</code> on every run.{' '}
          <Link to="/agents" className="ag-link">
            Agents
          </Link>
        </span>
        <Button
          size="sm"
          disabled={!data}
          onClick={() =>
            data &&
            navigator.clipboard.writeText(data.markdown).then(
              () => toast({ message: 'Copied the markdown' }),
              () => toast({ message: 'Couldn’t copy. Select the text instead.' }),
            )
          }
        >
          Copy markdown
        </Button>
      </div>
      <div className="cx-preview-scroll">
        {isPending ? (
          <div className="lg-loading" aria-busy="true" />
        ) : (
          data && <Prose html={data.html} className="cx-preview-prose" />
        )}
      </div>
    </div>
  )
}
