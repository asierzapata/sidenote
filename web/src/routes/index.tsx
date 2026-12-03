import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { useEffect, useMemo, useRef, useState } from 'react'

import type { Item } from '../lib/api'
import { formatDate, TYPE_LABEL } from '../lib/format'
import { useKeys } from '../lib/keyboard'
import { triageOrder, useSetStatus, useToday } from '../lib/queries'

export const Route = createFileRoute('/')({ component: TodayScreen })

// The item you last opened or moved to, so coming back to Today keeps your place.
let lastSelectedId: number | null = null

function TodayScreen() {
  const { data: today, isPending, error } = useToday()
  const order = useMemo(() => triageOrder(today), [today])
  const navigate = useNavigate()
  const setStatus = useSetStatus()
  const [selectedId, setSelectedId] = useState<number | null>(lastSelectedId)

  const index = order.findIndex((i) => i.id === selectedId)
  const selected = index >= 0 ? order[index] : undefined

  function select(item: Item | undefined) {
    if (!item) return
    lastSelectedId = item.id
    setSelectedId(item.id)
    document.getElementById(`item-${item.id}`)?.scrollIntoView({ block: 'nearest' })
  }

  useKeys({
    j: () => select(order[index + 1] ?? order[0]),
    k: () => select(order[index - 1] ?? order[0]),
    Enter: () => selected && navigate({ to: '/items/$id', params: { id: String(selected.id) } }),
    r: () => selected && setStatus.mutate({ id: selected.id, status: selected.status === 'new' ? 'read' : 'new' }),
    d: () => selected && setStatus.mutate({ id: selected.id, status: selected.status === 'done' ? 'read' : 'done' }),
    o: () => selected?.link && window.open(selected.link, '_blank', 'noopener,noreferrer'),
  })

  if (isPending) return <main className="page" aria-busy="true" />
  if (error) return <main className="page"><p className="quiet">{error.message}</p></main>

  const nothing = order.length === 0 && today.open_tasks.length === 0

  return (
    <main className="page today">
      <h1 className="page-title">Today</h1>

      {nothing && <p className="quiet">Nothing new. Agents haven't left anything since you last cleared this.</p>}

      {today.needs_action.length > 0 && (
        <section className="today-section" aria-labelledby="needs-you">
          <h2 id="needs-you" className="section-title">Needs you</h2>
          <ItemList items={today.needs_action} selectedId={selectedId} onSelect={select} showSource />
        </section>
      )}

      {today.new_by_source.map((group) => (
        <section key={group.source} className="today-section" aria-labelledby={`source-${group.source}`}>
          <h2 id={`source-${group.source}`} className="section-title">{group.source}</h2>
          <ItemList items={group.items} selectedId={selectedId} onSelect={select} />
        </section>
      ))}

      {today.open_tasks.length > 0 && (
        <section className="today-section" aria-labelledby="tasks">
          <h2 id="tasks" className="section-title">Your tasks</h2>
          <ul className="task-list">
            {today.open_tasks.map((task) => (
              <li key={task.id} className="task">{task.title}</li>
            ))}
          </ul>
        </section>
      )}

      {order.length > 0 && <KeyHints />}
    </main>
  )
}

function ItemList({
  items,
  selectedId,
  onSelect,
  showSource = false,
}: {
  items: Item[]
  selectedId: number | null
  onSelect: (item: Item) => void
  showSource?: boolean
}) {
  return (
    <ul className="item-list">
      {items.map((item) => (
        <ItemRow key={item.id} item={item} selected={item.id === selectedId} onSelect={onSelect} showSource={showSource} />
      ))}
    </ul>
  )
}

function ItemRow({
  item,
  selected,
  onSelect,
  showSource,
}: {
  item: Item
  selected: boolean
  onSelect: (item: Item) => void
  showSource: boolean
}) {
  const ref = useRef<HTMLAnchorElement>(null)
  useEffect(() => {
    if (selected && document.activeElement !== ref.current && document.activeElement?.tagName !== 'INPUT') {
      ref.current?.focus({ preventScroll: true })
    }
  }, [selected])

  return (
    <li id={`item-${item.id}`}>
      <Link
        ref={ref}
        to="/items/$id"
        params={{ id: String(item.id) }}
        className="item-row"
        data-selected={selected || undefined}
        data-status={item.status}
        onFocus={() => onSelect(item)}
      >
        <span className="item-row-title">{item.title}</span>
        <span className="item-row-meta">
          {TYPE_LABEL[item.type]}
          {showSource && <> · {item.source}</>} · {formatDate(item.date)}
          {item.status !== 'new' && <> · {item.status === 'done' ? 'Done' : 'Read'}</>}
        </span>
      </Link>
    </li>
  )
}

function KeyHints() {
  return (
    <p className="key-hints" aria-hidden="true">
      <kbd>j</kbd> <kbd>k</kbd> move · <kbd>↵</kbd> open · <kbd>r</kbd> read · <kbd>d</kbd> done · <kbd>o</kbd> link
    </p>
  )
}
