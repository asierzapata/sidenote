import { createFileRoute, Link } from '@tanstack/react-router'
import { useState } from 'react'

import { useToast } from '../components/Toast'
import type { Label } from '../lib/api'
import { useLabelAction, useLabels } from '../lib/queries'

export const Route = createFileRoute('/labels')({ component: LabelsScreen })

function LabelsScreen() {
  const { data: labels, isPending, error } = useLabels()
  return (
    <main className="page narrow">
      <div className="page-heading">
        <h1 className="page-title">Labels</h1>
        <p className="lede">Renaming or merging changes every entry that carries the label. An agent that keeps using the old name brings it back.</p>
      </div>
      {isPending ? (
        <div aria-busy="true" />
      ) : error ? (
        <p className="quiet">{error.message}</p>
      ) : labels.length === 0 ? (
        <p className="quiet">No labels yet.</p>
      ) : (
        <ul className="agent-list label-list">
          {labels.map((l) => <LabelRow key={l.id} label={l} labels={labels} />)}
        </ul>
      )}
    </main>
  )
}

function LabelRow({ label, labels }: { label: Label; labels: Label[] }) {
  const [mode, setMode] = useState<'rename' | 'merge' | null>(null)
  const [name, setName] = useState(label.name)
  const [into, setInto] = useState<number | ''>('')
  const action = useLabelAction()
  const toast = useToast()
  const done = (message: string) => {
    setMode(null)
    toast({ message })
  }

  return (
    <li className="label-item">
      <div className="label-line">
        <Link to="/search" search={{ label: label.name }} className="label-name">#{label.name}</Link>
        <span className="meta-quiet">{label.count === 1 ? '1 entry' : `${label.count} entries`}</span>
        <span className="meta-spacer" />
        <button type="button" className="pill pill-quiet" aria-expanded={mode === 'rename'} onClick={() => setMode(mode === 'rename' ? null : 'rename')}>Rename</button>
        {labels.length > 1 && (
          <button type="button" className="pill pill-quiet" aria-expanded={mode === 'merge'} onClick={() => setMode(mode === 'merge' ? null : 'merge')}>Merge</button>
        )}
      </div>
      {mode === 'rename' && (
        <form
          className="label-form reveal"
          onSubmit={(e) => {
            e.preventDefault()
            action.mutate({ kind: 'rename', id: label.id, name }, { onSuccess: (l) => done(`Renamed to #${l.name}`) })
          }}
        >
          <label className="field">
            <span className="field-label">New name</span>
            <input autoFocus value={name} autoCapitalize="off" spellCheck={false} onChange={(e) => setName(e.target.value.toLowerCase())} />
          </label>
          {action.error && <p className="field-error" role="alert">{action.error.message}</p>}
          <div className="form-actions">
            <button type="button" className="pill pill-quiet" onClick={() => setMode(null)}>Cancel</button>
            <button type="submit" className="pill pill-primary" disabled={!name.trim() || name === label.name || action.isPending}>Rename</button>
          </div>
        </form>
      )}
      {mode === 'merge' && (
        <form
          className="label-form reveal"
          onSubmit={(e) => {
            e.preventDefault()
            if (into === '') return
            const target = labels.find((l) => l.id === into)
            action.mutate({ kind: 'merge', id: label.id, into }, { onSuccess: () => done(`Merged into #${target?.name ?? ''}`) })
          }}
        >
          <label className="field">
            <span className="field-label">Move its entries to</span>
            <select autoFocus value={into} onChange={(e) => setInto(e.target.value ? Number(e.target.value) : '')}>
              <option value="">Choose a label</option>
              {labels.filter((l) => l.id !== label.id).map((l) => <option key={l.id} value={l.id}>#{l.name}</option>)}
            </select>
          </label>
          {action.error && <p className="field-error" role="alert">{action.error.message}</p>}
          <div className="form-actions">
            <button type="button" className="pill pill-quiet" onClick={() => setMode(null)}>Cancel</button>
            <button type="submit" className="pill pill-primary" disabled={into === '' || action.isPending}>Merge and remove #{label.name}</button>
          </div>
        </form>
      )}
    </li>
  )
}
