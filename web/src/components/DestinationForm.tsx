import { useState } from 'react'

import { Form, FormActions } from '../design-system/patterns/Form/Form'
import { Button } from '../design-system/primitives/Button/Button'
import { Field, FieldDescription, FieldError, FieldLabel } from '../design-system/primitives/Field/Field'
import { Input } from '../design-system/primitives/Input/Input'
import { Select, SelectContent, SelectItem, SelectTrigger } from '../design-system/primitives/Select/Select'
import type { Destination, Level } from '../lib/api'
import { destinationName, LEVEL_OPTIONS } from '../lib/destinations'
import type { DestinationPatch } from '../lib/queries'

type Values = { name: string; address: string; token: string; level: Level; label: string }

const cleanLabel = (raw: string) => raw.trim().replace(/^#/, '').toLowerCase()

/** A destination's settings. Without `destination` it adds a ticket printer. Saves only what
 * changed, so an untouched token is never sent. */
export function DestinationForm({
  destination,
  labels,
  busy,
  error,
  autoFocus,
  onSave,
}: {
  destination?: Destination
  /** The labels in use, to say when one isn't. */
  labels: string[]
  busy: boolean
  error?: string | null
  autoFocus?: boolean
  onSave: (values: DestinationPatch) => void
}) {
  const filter = destination?.filters[0]
  const saved: Values = {
    name: destination?.name ?? '',
    address: destination?.address ?? '',
    token: '',
    level: filter?.min_level ?? 'urgent',
    label: filter?.label ?? '',
  }
  const [v, setV] = useState(saved)
  const set = (patch: Partial<Values>) => setV((old) => ({ ...old, ...patch }))

  const printer = !destination || destination.channel === 'printer'
  // Several filters can only be set through the API; this form would lose all but one.
  const oneFilter = !destination || destination.filters.length === 1
  const label = cleanLabel(v.label)
  const address = v.address.trim()
  const token = v.token.trim()
  const moved = !!destination && printer && address !== saved.address

  const patch: DestinationPatch = {}
  if (v.name.trim() !== saved.name) patch.name = v.name.trim()
  if (printer && address !== saved.address) patch.address = address
  if (token) patch.token = token
  if (!destination || v.level !== saved.level || label !== saved.label) patch.filters = [{ min_level: v.level, label: label || null }]

  const dirty = Object.keys(patch).length > 0
  const complete = printer ? !!v.name.trim() && !!address && (!!token || (!!destination && !moved)) : true

  return (
    <Form
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault()
        if (dirty && complete && !busy) onSave(patch)
      }}
    >
      <Field>
        <FieldLabel>Name</FieldLabel>
        <Input
          autoFocus={autoFocus}
          value={v.name}
          maxLength={60}
          placeholder={destination ? destinationName({ ...destination, name: '' }) : 'Kitchen printer'}
          onValueChange={(name) => set({ name })}
        />
      </Field>

      {printer && (
        <>
          <Field>
            <FieldLabel>Address</FieldLabel>
            <Input
              value={v.address}
              inputMode="url"
              autoCapitalize="off"
              spellCheck={false}
              placeholder="http://my-mac.my-tailnet.ts.net:4180"
              onValueChange={(next) => set({ address: next })}
            />
            <FieldDescription>Where the ticket service answers on your Tailscale network.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel>Token</FieldLabel>
            <Input
              type="password"
              autoComplete="new-password"
              value={v.token}
              placeholder={destination?.has_token ? 'Saved' : 'Paste the token'}
              onValueChange={(next) => set({ token: next })}
            />
            <FieldDescription>
              {moved
                ? 'Enter the token again, because the address changed.'
                : destination?.has_token
                  ? 'Leave it empty to keep the one saved.'
                  : 'Kept on the server and never shown again.'}
            </FieldDescription>
          </Field>
        </>
      )}

      {oneFilter && (
        <>
          <Field>
            <FieldLabel>Receives</FieldLabel>
            <Select items={LEVEL_OPTIONS} value={v.level} onValueChange={(next) => next && set({ level: next as Level })}>
              <SelectTrigger />
              <SelectContent>
                {LEVEL_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldDescription>What you write yourself is sent only when it’s urgent.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel>Only with this label</FieldLabel>
            <Input
              value={v.label}
              autoCapitalize="off"
              spellCheck={false}
              placeholder="Any label"
              onValueChange={(next) => set({ label: next })}
            />
            {label && !labels.includes(label) && <FieldDescription>Nothing carries #{label} yet.</FieldDescription>}
          </Field>
        </>
      )}

      {error && (
        <Field invalid>
          <FieldError match>{error}</FieldError>
        </Field>
      )}

      {(dirty || !destination) && (
        <FormActions>
          {destination && (
            <Button variant="quiet" size="sm" onClick={() => setV(saved)}>
              Reset
            </Button>
          )}
          <Button type="submit" variant="primary" size="sm" disabled={!dirty || !complete || busy}>
            {busy ? 'Saving…' : destination ? 'Save changes' : 'Add printer'}
          </Button>
        </FormActions>
      )}
    </Form>
  )
}
