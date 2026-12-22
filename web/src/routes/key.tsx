import { createFileRoute, useNavigate, useRouter } from '@tanstack/react-router'
import { useState } from 'react'

import { ApiError, checkKey } from '../lib/api'
import { saveKey } from '../lib/auth'
import { Button } from '../design-system/primitives/Button/Button'
import { Field, FieldError, FieldLabel } from '../design-system/primitives/Field/Field'
import { Input } from '../design-system/primitives/Input/Input'

export const Route = createFileRoute('/key')({
  validateSearch: (search: Record<string, unknown>): { next?: string } =>
    typeof search.next === 'string' && search.next.startsWith('/') && !search.next.startsWith('//')
      ? { next: search.next }
      : {},
  component: KeyScreen,
})

function KeyScreen() {
  const navigate = useNavigate()
  const router = useRouter()
  const { next } = Route.useSearch()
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
      if (next) router.history.push(next)
      else navigate({ to: '/' })
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) setError("That key doesn't open Sidenote.")
      else setError(err instanceof Error ? err.message : "Couldn't sign in. Check your connection and try again.")
    } finally {
      setChecking(false)
    }
  }

  return (
    <main className="key-screen">
      <form onSubmit={submit} className="key-form">
        <h1 className="key-title">Sidenote</h1>
        <p className="key-lede">
          {next ? 'Sign in with your owner key to connect a chat app.' : 'Sign in with your owner key.'}
        </p>
        <Field invalid={!!error}>
          <FieldLabel>Owner key</FieldLabel>
          <Input
            size="lg"
            shape="pill"
            type="password"
            autoComplete="current-password"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            autoFocus
            value={key}
            onValueChange={setKey}
            placeholder="sn_…"
          />
          {error && (
            <FieldError match role="alert">
              {error}
            </FieldError>
          )}
        </Field>
        <Button type="submit" variant="primary" className="key-action" disabled={checking || !key.trim()}>
          {checking ? 'Checking…' : 'Sign in'}
        </Button>
        <p className="key-help">
          The key stays in this browser. <code>sidenote init</code> prints it on the server, and{' '}
          <code>sidenote owner rekey</code> replaces it.
        </p>
      </form>
    </main>
  )
}
