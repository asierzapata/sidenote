import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'

import { ApiError, checkKey } from '../lib/api'
import { saveKey } from '../lib/auth'

export const Route = createFileRoute('/key')({ component: KeyScreen })

function KeyScreen() {
  const navigate = useNavigate()
  const [key, setKey] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    const trimmed = key.trim()
    if (!trimmed) return
    setChecking(true)
    setError(null)
    try {
      const me = await checkKey(trimmed)
      if (me.kind !== 'owner') {
        setError(`That's ${me.name}'s agent token. Sign in with your owner key.`)
        return
      }
      saveKey(trimmed)
      navigate({ to: '/' })
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) setError("That key doesn't open Sidenote.")
      else setError(err instanceof Error ? err.message : 'Something went wrong.')
    } finally {
      setChecking(false)
    }
  }

  return (
    <main className="key-screen">
      <form onSubmit={submit} className="key-form">
        <h1 className="key-title">Sidenote</h1>
        <p className="key-lede">Sign in with your owner key.</p>
        <label className="field">
          <span className="field-label">Owner key</span>
          <input
            type="password"
            autoComplete="current-password"
            autoCapitalize="off"
            spellCheck={false}
            autoFocus
            value={key}
            onChange={(e) => setKey(e.target.value)}
            placeholder="sn_…"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'key-error' : undefined}
          />
        </label>
        {error && (
          <p id="key-error" className="field-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="pill pill-primary" disabled={checking || !key.trim()}>
          {checking ? 'Checking…' : 'Sign in'}
        </button>
        <p className="key-help">
          The key stays in this browser. <code>sidenote init</code> prints it on the server, and{' '}
          <code>sidenote owner rekey</code> replaces it.
        </p>
      </form>
    </main>
  )
}
