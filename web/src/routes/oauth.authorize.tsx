import { createFileRoute } from '@tanstack/react-router'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Button } from '../design-system/primitives/Button/Button'
import { useEffect, useState } from 'react'

import { api, ApiError } from '../lib/api'
import { useAgents } from '../lib/queries'
import { Eyebrow } from '../design-system/primitives/Eyebrow/Eyebrow'
import { Select, SelectTrigger, SelectContent, SelectItem } from '../design-system/primitives/Select/Select'
import { Field, FieldError, FieldLabel } from '../design-system/primitives/Field/Field'
import { Input } from '../design-system/primitives/Input/Input'

// A chat app (Gemini, ChatGPT, claude.ai) sends me here to approve its connection to /mcp.
// Approving picks the agent it will act as. See docs/mcp.md.
export const Route = createFileRoute('/oauth/authorize')({ component: Consent })

interface ConsentRequest {
  client_name: string
  redirect_host: string
  suggested_name: string
  deny_url: string
}

const NEW = 'new'

function Consent() {
  // The client's query, passed on exactly as it arrived.
  const [query] = useState(() => window.location.search)
  const request = useQuery({
    queryKey: ['oauth-request', query],
    queryFn: () => api<ConsentRequest>('GET', `/oauth/request${query}`),
    retry: false,
  })
  const { data: agents = [] } = useAgents()
  const [choice, setChoice] = useState(NEW)
  const [name, setName] = useState('')

  const req = request.data
  useEffect(() => {
    if (!req) return
    setName(req.suggested_name)
    // Connecting the same app again: offer the agent it was before.
    const before = agents.find((a) => a.connected_app === req.client_name || a.name === req.suggested_name)
    if (before) setChoice(String(before.id))
  }, [req, agents])

  const approve = useMutation({
    mutationFn: () => {
      const params = Object.fromEntries(new URLSearchParams(query))
      const as = choice === NEW ? { name: name.trim() } : { agent_id: Number(choice) }
      return api<{ redirect_url: string }>('POST', '/oauth/approve', { ...params, ...as })
    },
    onSuccess: ({ redirect_url }) => window.location.assign(redirect_url),
  })

  if (request.isPending) {
    return (
      <main className="key-screen">
        <div className="key-form consent">
          <p className="key-lede">Checking the request…</p>
        </div>
      </main>
    )
  }

  if (!req) {
    const message =
      request.error instanceof ApiError
        ? request.error.message
        : "Couldn't load the connection request. Try connecting again from the app."
    return (
      <main className="key-screen">
        <div className="key-form consent">
          <h1 className="key-title">Can't connect</h1>
          <p className="key-lede" role="alert">
            {message}
          </p>
        </div>
      </main>
    )
  }

  const items = [
    { value: NEW, label: 'A new agent' },
    ...agents.map((a) => ({ value: String(a.id), label: a.name })),
  ]
  const error =
    approve.error instanceof ApiError
      ? approve.error.message
      : approve.error
        ? "Couldn't approve the connection. Check your connection and try again."
        : null

  return (
    <main className="key-screen">
      <form
        className="key-form consent"
        onSubmit={(e) => {
          e.preventDefault()
          if (approve.isPending || approve.isSuccess) return
          if (choice === NEW && !name.trim()) return
          approve.mutate()
        }}
      >
        <Eyebrow>Connect a chat app</Eyebrow>
        <h1 className="key-title" dir="auto">
          {req.client_name}
        </h1>
        <p className="key-lede">
          It will read everything in Sidenote and write as one of your agents: what it files carries that agent's name,
          you can revert any change, and revoking the agent disconnects it. It can't dismiss, snooze, delete or touch your
          Context.
        </p>

        <Field>
          <FieldLabel>Connect as</FieldLabel>
          <Select items={items} value={choice} onValueChange={(v) => v && setChoice(String(v))}>
            <SelectTrigger />
            <SelectContent>
              {items.map((o) => (
                <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>

        {choice === NEW && (
          <Field invalid={!!error}>
            <FieldLabel>Agent name</FieldLabel>
            <Input
              shape="pill"
              value={name}
              autoCapitalize="off"
              spellCheck={false}
              onValueChange={(v) => setName(v.toLowerCase().replace(/\s+/g, '-'))}
            />
            {error && <FieldError match>{error}</FieldError>}
          </Field>
        )}
        {choice !== NEW && error && (
          <p className="field-error" role="alert">
            {error}
          </p>
        )}

        <div className="consent-actions">
          <Button render={<a href={req.deny_url} />} disabled={approve.isPending}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            disabled={approve.isPending || approve.isSuccess || (choice === NEW && !name.trim())}
          >
            {approve.isPending || approve.isSuccess ? 'Connecting…' : 'Connect'}
          </Button>
        </div>
        <p className="key-help">Either way you'll go back to {req.redirect_host}.</p>
      </form>
    </main>
  )
}
