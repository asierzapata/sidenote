import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'

import { ApiError, checkKey } from '../lib/api'
import { saveSpace, useSpaces } from '../lib/spaces'

export const Route = createFileRoute('/key')({ component: KeyScreen })

function KeyScreen() {
  const navigate = useNavigate()
  const { spaces } = useSpaces()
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
      const space = await checkKey(trimmed)
      if (space.role !== 'owner') {
        setError("That's the agent key for this space. Use the owner key here.")
        return
      }
      saveSpace({ name: space.name, key: trimmed })
      navigate({ to: '/' })
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) setError("That key doesn't open a space.")
      else setError(err instanceof Error ? err.message : 'Something went wrong.')
    } finally {
      setChecking(false)
    }
  }

  return (
    <main className="key-screen">
      <form onSubmit={submit} className="key-form">
        <h1 className="key-title">Sidenote</h1>
        <p className="key-lede">
          {spaces.length ? 'Add another space with its key.' : 'Enter a space key to open it in this browser.'}
        </p>
        <label className="field">
          <span className="field-label">Space key</span>
          <input
            type="password"
            autoComplete="off"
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
        <button type="submit" className="button button-primary" disabled={checking || !key.trim()}>
          {checking ? 'Checking…' : 'Open'}
        </button>
        <p className="key-help">
          The key stays in this browser. Create spaces and keys on the server with <code>sidenote space create</code>.
        </p>
      </form>
    </main>
  )
}
