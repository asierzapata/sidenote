import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useState } from 'react'

import { useToast } from '../components/Toast'
import { api, type Agent, type PushSubscriptionRecord } from '../lib/api'
import { ago } from '../lib/format'
import { currentBrowserEndpoint, disablePushOnThisDevice, enablePushOnThisDevice, pushSupport } from '../lib/push'
import { useAgentAction, useAgents, type NewToken } from '../lib/queries'

export const Route = createFileRoute('/agents')({ component: AgentsScreen })

const COLORS = ['#2f5fa3', '#2f7d55', '#6b5ba8', '#a3562f', '#8a6d1f', '#2f7f87', '#a33f6b']
const INTERVALS: [string, number | null][] = [
  ['Whenever it has something', null],
  ['Every hour', 60],
  ['Every day', 24 * 60],
  ['Every week', 7 * 24 * 60],
]

function cadence(a: Agent) {
  const found = INTERVALS.find(([, m]) => m === a.expected_interval_minutes)
  if (found) return found[0]
  return `Every ${a.expected_interval_minutes} minutes`
}

function AgentsScreen() {
  const { data: agents, isPending, error } = useAgents()
  const [creating, setCreating] = useState(false)
  const [token, setToken] = useState<(NewToken & { name: string }) | null>(null)

  if (isPending) return <main className="page" aria-busy="true" />
  if (error) return <main className="page"><p className="quiet">{error.message}</p></main>

  return (
    <main className="page agents">
      <div className="agents-head">
        <div className="page-heading">
          <h1 className="page-title">Agents</h1>
          <p className="lede">They read everything here and write when they have something for you. Nothing here talks back to them.</p>
        </div>
        {!creating && (
          <button type="button" className="pill pill-primary" onClick={() => setCreating(true)}>
            New agent
          </button>
        )}
      </div>

      {token && <TokenPanel {...token} onDone={() => setToken(null)} />}
      {creating && (
        <NewAgent
          used={agents.length}
          onCancel={() => setCreating(false)}
          onCreated={(name, t) => {
            setCreating(false)
            setToken({ name, ...t })
          }}
        />
      )}

      {agents.length === 0 && !creating ? (
        <p className="quiet">No agents yet. Each agent gets its own token, so everything it writes carries its name.</p>
      ) : (
        <ul className="agent-list">
          {agents.map((a) => (
            <AgentRow key={a.id} agent={a} onToken={(t) => setToken({ name: a.name, ...t })} />
          ))}
        </ul>
      )}

      <PushSection />
    </main>
  )
}

function PushSection() {
  const toast = useToast()
  const [support, setSupport] = useState(() => pushSupport())
  const [subs, setSubs] = useState<PushSubscriptionRecord[] | null>(null)
  const [endpoint, setEndpoint] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let active = true
    Promise.all([
      api<{ subscriptions: PushSubscriptionRecord[] }>('GET', '/push/subscriptions').then((r) => r.subscriptions),
      currentBrowserEndpoint(),
    ])
      .then(([list, ep]) => {
        if (!active) return
        setSubs(list)
        setEndpoint(ep)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [])

  const here = subs?.find((s) => s.endpoint === endpoint) ?? null
  const others = (subs ?? []).filter((s) => s.endpoint !== endpoint)

  const toggle = async () => {
    setBusy(true)
    try {
      if (here) {
        await disablePushOnThisDevice(here.id)
        setSubs((prev) => (prev ?? []).filter((s) => s.id !== here.id))
        setEndpoint(null)
        toast({ message: 'Push notifications turned off on this device' })
      } else {
        const created = await enablePushOnThisDevice()
        setSubs((prev) => [...(prev ?? []).filter((s) => s.id !== created.id), created])
        setEndpoint(created.endpoint)
        toast({ message: 'Push notifications enabled on this device' })
      }
    } catch (e) {
      setSupport(pushSupport())
      toast({ message: e instanceof Error ? e.message : 'Could not update push notifications' })
    } finally {
      setBusy(false)
    }
  }

  const removeOther = async (sub: PushSubscriptionRecord) => {
    try {
      await api<void>('DELETE', `/push/subscriptions/${sub.id}`)
      setSubs((prev) => (prev ?? []).filter((s) => s.id !== sub.id))
      toast({ message: `Removed ${sub.user_agent || 'device'}` })
    } catch (e) {
      toast({ message: e instanceof Error ? e.message : 'Could not remove device' })
    }
  }

  return (
    <section className="push-section" aria-label="Push notifications">
      <div className="push-head">
        <div>
          <h2 className="push-title">Urgent push notifications</h2>
          <p className="push-lede">Only urgent entries push — when filed, re-raised, or when a snooze ends.</p>
        </div>
        {support.kind === 'ready' && (
          <button
            type="button"
            className={here ? 'pill pill-quiet' : 'pill pill-primary'}
            disabled={busy || subs === null}
            onClick={toggle}
          >
            {here ? 'Turn off on this device' : 'Enable on this device'}
          </button>
        )}
      </div>

      {support.kind === 'ios-browser' && (
        <p className="push-note">On iPhone, add Sidenote to your Home Screen first, then open it from there to enable push.</p>
      )}
      {support.kind === 'denied' && (
        <p className="push-note">Notifications are blocked for Sidenote in this browser's settings.</p>
      )}
      {support.kind === 'unsupported' && (
        <p className="push-note">This browser doesn't support web push notifications.</p>
      )}

      {others.length > 0 && (
        <ul className="push-devices">
          {others.map((s) => (
            <li key={s.id} className="push-device">
              <span className="meta-strong">{s.user_agent || 'Subscribed device'}</span>
              <span className="push-device-meta">
                {s.last_ok_at ? `Last delivered ${ago(s.last_ok_at)}` : `Added ${ago(s.created_at)}`}
              </span>
              <button type="button" className="pill pill-quiet" onClick={() => removeOther(s)}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function AgentRow({ agent: a, onToken }: { agent: Agent; onToken: (t: NewToken) => void }) {
  const [open, setOpen] = useState(false)
  const action = useAgentAction()
  const toast = useToast()
  return (
    <li className="agent">
      <button type="button" className="agent-row" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="monogram" style={{ color: a.color, background: `color-mix(in srgb, ${a.color} 14%, transparent)` }} aria-hidden="true">
          {a.name.slice(0, 2).toUpperCase()}
        </span>
        <span className="agent-name">
          <span className="meta-strong">{a.name}</span>
          <span className="agent-cadence">{cadence(a)}</span>
        </span>
        <span className="agent-seen" data-quiet={a.quiet || undefined}>
          {a.quiet && <span className="needs-dot" aria-hidden="true" />}
          {a.quiet ? `Missed a run · last seen ${ago(a.last_seen_at)}` : `Last seen ${ago(a.last_seen_at)}`}
        </span>
      </button>
      {open && (
        <div className="agent-actions">
          <button
            type="button"
            className="pill"
            onClick={() => {
              if (!confirm(`Give ${a.name} a new token? The current one stops working at once.`)) return
              action.mutate({ kind: 'rotate', id: a.id }, { onSuccess: (t) => t && onToken(t), onError: (e) => toast({ message: e.message }) })
            }}
          >
            New token
          </button>
          <button
            type="button"
            className="pill pill-quiet pill-danger"
            onClick={() => {
              if (!confirm(`Revoke ${a.name}? Its token stops working; what it wrote stays.`)) return
              action.mutate({ kind: 'revoke', id: a.id }, { onSuccess: () => toast({ message: `${a.name} revoked` }), onError: (e) => toast({ message: e.message }) })
            }}
          >
            Revoke
          </button>
        </div>
      )}
    </li>
  )
}

function NewAgent({ used, onCancel, onCreated }: { used: number; onCancel: () => void; onCreated: (name: string, t: NewToken) => void }) {
  const [name, setName] = useState('')
  const [color, setColor] = useState(COLORS[used % COLORS.length])
  const [interval, setInterval] = useState<number | null>(null)
  const action = useAgentAction()

  return (
    <form
      className="panel new-agent"
      onSubmit={(e) => {
        e.preventDefault()
        action.mutate(
          { kind: 'create', name: name.trim(), color, ...(interval ? { expected_interval_minutes: interval } : {}) },
          { onSuccess: (t) => t && onCreated(name.trim(), t) },
        )
      }}
    >
      <label className="field">
        <span className="field-label">Name</span>
        <input
          autoFocus
          value={name}
          autoCapitalize="off"
          spellCheck={false}
          placeholder="prod-monitor"
          onChange={(e) => setName(e.target.value.toLowerCase().replace(/\s+/g, '-'))}
        />
      </label>
      <fieldset className="field">
        <legend className="field-label">Colour</legend>
        <div className="swatches">
          {COLORS.map((c) => (
            <button
              key={c}
              type="button"
              className="swatch"
              style={{ background: c }}
              aria-label={c}
              aria-pressed={c === color}
              onClick={() => setColor(c)}
            />
          ))}
        </div>
      </fieldset>
      <label className="field">
        <span className="field-label">Runs</span>
        <select value={interval ?? ''} onChange={(e) => setInterval(e.target.value ? Number(e.target.value) : null)}>
          {INTERVALS.map(([label, m]) => (
            <option key={label} value={m ?? ''}>{label}</option>
          ))}
        </select>
      </label>
      {action.error && <p className="field-error" role="alert">{action.error.message}</p>}
      <div className="form-actions">
        <button type="button" className="pill pill-quiet" onClick={onCancel}>Cancel</button>
        <button type="submit" className="pill pill-primary" disabled={!name.trim() || action.isPending}>Create agent</button>
      </div>
    </form>
  )
}

function TokenPanel({ name, token, instructions, onDone }: NewToken & { name: string; onDone: () => void }) {
  const [copied, setCopied] = useState<'token' | 'prompt' | null>(null)
  const copy = (what: 'token' | 'prompt', text: string) =>
    navigator.clipboard.writeText(text).then(() => setCopied(what), () => {})
  return (
    <div className="panel token-panel" role="status">
      <p>
        <span className="meta-strong">{name}</span>'s token. It's shown once. Copy the instructions and paste them into
        the agent: they include the token, where Sidenote is, and the guide it has to follow.
      </p>
      <code className="token">{token}</code>
      <div className="form-actions">
        <button type="button" className="pill" onClick={() => copy('token', token)}>
          {copied === 'token' ? 'Copied' : 'Copy token'}
        </button>
        <button type="button" className="pill" onClick={() => copy('prompt', instructions)}>
          {copied === 'prompt' ? 'Copied' : 'Copy agent instructions'}
        </button>
        <button type="button" className="pill pill-primary" onClick={onDone}>Done</button>
      </div>
    </div>
  )
}
