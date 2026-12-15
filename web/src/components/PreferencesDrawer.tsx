// Preferences: a drawer from the right edge (a bottom sheet on phones) with appearance swatches,
// notification levels per device, my day's hours, the timezone, the app version, and sign out.

import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '@ui-sdk/react/alert-dialog'
import { Button } from '../design-system/primitives/Button/Button'
import {
  Drawer,
  DrawerBackdrop,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
} from '@ui-sdk/react/drawer'
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import { Radio, RadioGroup } from '@ui-sdk/react/radio'
import { Select, SelectContent, SelectItem, SelectItemIndicator, SelectTrigger, SelectValue } from '@ui-sdk/react/select'
import { SegmentedControl, SegmentedControlItem } from '../design-system/primitives/SegmentedControl/SegmentedControl'
import { Switch, SwitchThumb } from '@ui-sdk/react/switch'
import { useCallback, useEffect, useState } from 'react'

import { api, type DeviceKey, type PushLevel, type PushSubscriptionRecord } from '../lib/api'
import { forgetKey } from '../lib/auth'
import { PHONE } from '../lib/breakpoints'
import { ago, localDay, when } from '../lib/format'
import { currentBrowserEndpoint, enablePushOnThisDevice, pushSupport } from '../lib/push'
import { useDayHours, useDeviceKeyAction, useDeviceKeys, useMe, useSetDayHours, useSetWeeklyDigest } from '../lib/queries'
import { hourLabel } from '../lib/snooze'
import { useTheme, type ThemeChoice } from '../lib/theme'
import { buildTime, checkForUpdate, currentBuild, reloadApp, setUpdatePanelOpen, useUpdateStatus } from '../lib/update'
import { Check, Close } from './Icons'
import { useToast } from './Toast'
import { Eyebrow } from '../design-system/primitives/Eyebrow/Eyebrow'

type Props = {
  open: boolean
  onClose: () => void
}

const THEMES: { value: ThemeChoice; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Paper' },
  { value: 'dark', label: 'Charcoal' },
]


const LEVEL: Record<PushLevel, { label: string; name: string; desc: string }> = {
  off: { label: 'Off', name: 'Off', desc: 'Nothing, not even urgent' },
  urgent: {
    label: 'Urgent',
    name: 'Urgent only',
    desc: 'Urgent entries, when they arrive, are re-raised or come back from a snooze',
  },
  all: { label: 'All', name: 'All', desc: 'Urgent, plus anything an agent files that asks for you' },
}
const LEVELS: PushLevel[] = ['off', 'urgent', 'all']

export function PreferencesDrawer({ open, onClose }: Props) {
  const { choice, setTheme } = useTheme()
  const toast = useToast()
  const [phone, setPhone] = useState(() => window.matchMedia(PHONE).matches)
  const [support, setSupport] = useState(() => pushSupport())
  const [subs, setSubs] = useState<PushSubscriptionRecord[] | null>(null)
  const [pushError, setPushError] = useState<string | null>(null)
  const [endpoint, setEndpoint] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone

  useEffect(() => {
    const mq = window.matchMedia(PHONE)
    const on = () => setPhone(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])

  const loadPush = useCallback(() => {
    let active = true
    setPushError(null)
    Promise.all([
      api<{ subscriptions: PushSubscriptionRecord[] }>('GET', '/push/subscriptions').then((r) => r.subscriptions),
      currentBrowserEndpoint(),
    ])
      .then(([list, ep]) => {
        if (!active) return
        setSubs(list)
        setEndpoint(ep)
      })
      .catch((e: unknown) => {
        if (!active) return
        setPushError(e instanceof Error ? e.message : 'Could not load push subscriptions')
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (!open) return
    return loadPush()
  }, [open, loadPush])

  const here = subs?.find((s) => s.endpoint === endpoint) ?? null
  const others = (subs ?? []).filter((s) => s.endpoint !== endpoint)

  // This device's level. A device that isn't subscribed reads as Off; choosing a level
  // subscribes it first. Off keeps the subscription, so coming back doesn't ask again.
  const setLevel = async (next: PushLevel) => {
    if (next === (here?.level ?? 'off')) return
    setBusy(true)
    try {
      let sub = here
      if (!sub) {
        if (next === 'off') return
        sub = await enablePushOnThisDevice()
        setEndpoint(sub.endpoint)
      }
      const updated =
        sub.level === next ? sub : await api<PushSubscriptionRecord>('PATCH', `/push/subscriptions/${sub.id}`, { level: next })
      setSubs((prev) => [...(prev ?? []).filter((s) => s.id !== updated.id), updated])
      toast({ message: `This device: ${LEVEL[next].name.toLowerCase()}` })
    } catch (e) {
      setSupport(pushSupport())
      toast({ message: e instanceof Error ? e.message : 'Could not update notifications' })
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

  const note =
    support.kind === 'ios-browser'
      ? 'On iPhone, add Sidenote to your Home Screen first, then open it from there to turn on push.'
      : support.kind === 'denied'
        ? "Notifications are blocked for Sidenote in this browser's settings."
        : support.kind === 'unsupported'
          ? "This browser doesn't support web push notifications."
          : null

  return (
    <>
      <Drawer side={phone ? 'bottom' : 'right'} open={open} onOpenChange={(next) => !next && onClose()}>
        <DrawerBackdrop className="pf-margin-backdrop" />
        <DrawerContent className="pf-margin" initialFocus="content">
          <header className="pf-margin-head">
            <DrawerTitle className="pf-margin-title">Preferences</DrawerTitle>
            <DrawerDescription className="visually-hidden">Appearance, notifications, my day, timezone, version, and session</DrawerDescription>
            <DrawerClose render={<Button variant="quiet" iconOnly />} aria-label="Close preferences">
              <Close size={15} />
            </DrawerClose>
          </header>

          <div className="pf-margin-body">
            <section className="pf-margin-section">
              <Eyebrow render={<h3 />}>Appearance</Eyebrow>
              <RadioGroup
                aria-label="Appearance"
                className="pf-swatches"
                value={choice}
                onValueChange={(v) => v && setTheme(v as ThemeChoice)}
              >
                {THEMES.map((t) => (
                  <label key={t.value} className="pf-swatch-option">
                    <Radio value={t.value} className="pf-swatch-radio">
                      <ThemeSwatch value={t.value} />
                    </Radio>
                    <span className="pf-swatch-label">{t.label}</span>
                  </label>
                ))}
              </RadioGroup>
            </section>

            <section className="pf-margin-section">
              <Eyebrow render={<h3 />}>Notifications</Eyebrow>
              {support.kind === 'ready' && (
                <div className="pf-level">
                  <div className="pf-switch-row">
                    <span className="pf-switch-title" id="pf-level-label">
                      This device
                    </span>
                    <SegmentedControl
                      aria-labelledby="pf-level-label"
                      
                      value={here?.level ?? 'off'}
                      disabled={busy || subs === null}
                      onValueChange={(v) => {
                        if (v === 'off' || v === 'urgent' || v === 'all') void setLevel(v)
                      }}
                    >
                      {LEVELS.map((l) => (
                        <SegmentedControlItem key={l} value={l}>
                          {LEVEL[l].label}
                        </SegmentedControlItem>
                      ))}
                    </SegmentedControl>
                  </div>
                  <p className="pf-desc">{here ? LEVEL[here.level].desc : 'Not set up on this device yet'}</p>
                </div>
              )}
              {note && <p className="pf-note">{note}</p>}
              {pushError && (
                <div className="pf-error-row" role="alert">
                  <span className="pf-desc">{pushError}</span>
                  <Button variant="quiet" size="sm" voice="label" onClick={() => loadPush()}>
                    Retry
                  </Button>
                </div>
              )}
              {others.length > 0 && (
                <ul className="pf-devices">
                  {others.map((d) => (
                    <li key={d.id} className="pf-device">
                      <span className="pf-device-name" title={d.user_agent || undefined}>
                        {d.user_agent || 'Subscribed device'}
                      </span>
                      <span className="pf-device-meta">
                        {LEVEL[d.level].name} ·{' '}
                        {d.last_ok_at ? `delivered ${ago(d.last_ok_at)}` : `added ${ago(d.created_at)}`}
                      </span>
                      <Button variant="quiet" size="sm" voice="label" className="pf-device-action" onClick={() => removeOther(d)}>
                        Remove
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <MyDay />

            <WeeklyLookback />

            <CaptureDeviceKeys open={open} />

            <BackupsAndExport />

            <section className="pf-margin-section">
              <Eyebrow render={<h3 />}>Timezone</Eyebrow>
              <p className="pf-desc">
                <code className="pf-mono">{tz}</code>, synced from this device.
              </p>
            </section>

            <Version open={open} />
          </div>

          <footer className="pf-margin-foot">
            <span className="pf-desc">Owner key saved in this browser</span>
            <Button variant="quiet" size="sm" voice="label" tone="danger" onClick={() => setConfirming(true)}>
              Sign out
            </Button>
          </footer>
        </DrawerContent>
      </Drawer>

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogBackdrop className="ui-dialog-backdrop" />
        <AlertDialogContent className="ag-alert-dialog">
          <AlertDialogTitle className="ag-dialog-title">Sign out of Sidenote here?</AlertDialogTitle>
          <AlertDialogDescription className="ag-dialog-desc">
            This browser forgets your owner key. You'll need it to sign back in; your agents keep posting.
          </AlertDialogDescription>
          <div className="ag-dialog-actions">
            <AlertDialogClose render={<Button variant="quiet" size="sm" />}>Cancel</AlertDialogClose>
            <AlertDialogClose
              value="confirm"
              render={<Button tone="danger" size="sm" />}
              onClick={() => {
                onClose()
                forgetKey()
              }}
            >
              Sign out
            </AlertDialogClose>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

const BUILT = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })

/** Which build this window runs, whether the server has a newer one, and a way to load it,
 *  for when the "new version" toast went by unseen. */
function Version({ open }: { open: boolean }) {
  const status = useUpdateStatus()
  const dev = import.meta.env.DEV

  // Opening Preferences asks again, so what it shows is current, and hides the update toast
  // while this section says the same.
  useEffect(() => {
    if (!open || dev) return
    setUpdatePanelOpen(true)
    void checkForUpdate(true)
    return () => setUpdatePanelOpen(false)
  }, [open, dev])

  const built = (build: string) => {
    const t = buildTime(build)
    return t ? BUILT.format(t) : build
  }

  let line: string
  if (dev) line = 'Development build, reloads as you edit.'
  else if (status.waiting)
    line = status.latest ? `A newer version is ready, built ${built(status.latest)}.` : 'A newer version is ready.'
  else if (status.checking && !status.checkedAt) line = 'Checking for a newer version…'
  else if (status.failed) line = "Couldn't reach Sidenote to check for a newer version."
  else if (status.checkedAt) line = `Up to date, checked ${ago(new Date(status.checkedAt).toISOString())}.`
  else line = 'Not checked yet.'

  return (
    <section className="pf-margin-section">
      <Eyebrow render={<h3 />}>Version</Eyebrow>
      <div className="pf-switch-row">
        <span className="pf-switch-title">
          Built <code className="pf-mono pf-build">{dev ? 'dev' : built(currentBuild)}</code>
        </span>
        {status.waiting ? (
          <Button variant="primary" size="sm" onClick={reloadApp}>
            Reload
          </Button>
        ) : (
          !dev && (
            <Button variant="quiet" size="sm" voice="label" disabled={status.checking} onClick={() => void checkForUpdate(true)}>
              Check now
            </Button>
          )
        )}
      </div>
      <p className="pf-desc" role="status" data-update={status.waiting ? 'ready' : undefined}>
        {line}
      </p>
    </section>
  )
}

const HOURS = Array.from({ length: 24 }, (_, h) => h)

function MyDay() {
  const hours = useDayHours()
  const save = useSetDayHours()
  const toast = useToast()
  const set = (patch: { morning_hour?: number; evening_hour?: number }) =>
    save.mutate(patch, { onError: (e) => toast({ message: e instanceof Error ? e.message : 'Could not save' }) })

  return (
    <section className="pf-margin-section">
      <Eyebrow render={<h3 />}>My day</Eyebrow>
      <div className="pf-hours">
        <HourSelect
          label="Morning"
          value={hours.morning_hour}
          options={HOURS.filter((h) => h < hours.evening_hour)}
          onChange={(h) => set({ morning_hour: h })}
        />
        <HourSelect
          label="Evening"
          value={hours.evening_hour}
          options={HOURS.filter((h) => h > hours.morning_hour)}
          onChange={(h) => set({ evening_hour: h })}
        />
      </div>
      <p className="pf-desc">Due tasks start asking in the morning. Snooze offers this evening and tomorrow morning.</p>
    </section>
  )
}

function WeeklyLookback() {
  const { data: me } = useMe()
  const save = useSetWeeklyDigest()
  const toast = useToast()
  const enabled = me?.kind === 'owner' ? me.weekly_digest_enabled : false

  return (
    <section className="pf-margin-section">
      <Eyebrow render={<h3 />}>Weekly look-back</Eyebrow>
      <Field className="pf-toggle-field">
        <div className="pf-switch-row">
          <div className="pf-toggle-copy">
            <FieldLabel className="pf-switch-title">Sunday summary</FieldLabel>
            <FieldDescription className="pf-desc">File a Sunday evening summary of the week</FieldDescription>
          </div>
          <Switch
            className="pf-switch"
            checked={enabled}
            disabled={save.isPending || me?.kind !== 'owner'}
            onCheckedChange={(next) =>
              save.mutate(next, {
                onError: (e) => toast({ message: e instanceof Error ? e.message : 'Could not save' }),
              })
            }
          >
            <SwitchThumb className="pf-switch-thumb" />
          </Switch>
        </div>
      </Field>
    </section>
  )
}

function CaptureDeviceKeys({ open }: { open: boolean }) {
  const { data: deviceKeys, error, refetch } = useDeviceKeys(open)
  const action = useDeviceKeyAction()
  const toast = useToast()
  const [name, setName] = useState('')
  const [minted, setMinted] = useState<{ key: DeviceKey; token: string } | null>(null)

  function handleCreate(e: React.FormEvent) {
    e.preventDefault()
    const clean = name.trim()
    if (!clean || action.isPending) return
    action.mutate(
      { kind: 'create', name: clean },
      {
        onSuccess: (res) => {
          setName('')
          if (res) setMinted(res)
          toast({ message: `Created capture key ${clean}` })
        },
        onError: (err) => toast({ message: err.message }),
      },
    )
  }

  function handleRevoke(key: DeviceKey) {
    action.mutate(
      { kind: 'revoke', id: key.id },
      {
        onSuccess: () => {
          setMinted((cur) => (cur?.key.id === key.id ? null : cur))
          toast({ message: `Revoked ${key.name}` })
        },
        onError: (err) => toast({ message: err.message }),
      },
    )
  }

  return (
    <section className="pf-margin-section">
      <Eyebrow render={<h3 />}>Capture device keys</Eyebrow>
      <p className="pf-desc">Capture-only tokens for phones, Shortcuts, or scripts. They can only file new entries.</p>

      {error && (
        <div className="pf-error-row" role="alert">
          <span className="pf-desc">{error.message}</span>
          <Button variant="quiet" size="sm" voice="label" onClick={() => refetch()}>
            Retry
          </Button>
        </div>
      )}

      {minted && (
        <div className="pf-token-box">
          <div className="pf-token-head">
            <Eyebrow>One-time token · {minted.key.name}</Eyebrow>
            <Button variant="quiet" size="sm" voice="label" onClick={() => setMinted(null)}>
              Done
            </Button>
          </div>
          <code className="pf-mono pf-token-val">{minted.token}</code>
          <div className="pf-token-actions">
            <Button
              variant="primary" size="sm"
              onClick={() => {
                void navigator.clipboard.writeText(minted.token).then(
                  () => toast({ message: 'Copied capture token' }),
                  () => toast({ message: 'Could not copy to clipboard' }),
                )
              }}
            >
              Copy
            </Button>
          </div>
          <p className="pf-desc">
            iOS Shortcuts: <code className="pf-mono">POST {window.location.origin}/api/v1/capture</code> with{' '}
            <code className="pf-mono">Authorization: Bearer &lt;token&gt;</code> and{' '}
            <code className="pf-mono">{'{"text":"..."}'}</code>.
          </p>
        </div>
      )}

      <form className="pf-key-form" onSubmit={handleCreate}>
        <Field className="pf-key-field">
          <FieldLabel className="visually-hidden">New capture key name</FieldLabel>
          <Input
            className="ag-input"
            value={name}
            placeholder="New capture key (e.g. iPhone Shortcuts)"
            onValueChange={setName}
          />
        </Field>
        <Button type="submit" variant="primary" size="sm" disabled={!name.trim() || action.isPending}>
          Create
        </Button>
      </form>

      {deviceKeys && deviceKeys.length > 0 && (
        <ul className="pf-devices">
          {deviceKeys.map((k) => (
            <li key={k.id} className="pf-device">
              <span className="pf-device-name" title={k.name} dir="auto">
                {k.name}
              </span>
              <span className="pf-device-meta">
                {k.last_used_at ? `used ${ago(k.last_used_at)}` : `created ${ago(k.created_at)}`}
              </span>
              <Button variant="quiet" size="sm" voice="label" data-danger disabled={action.isPending} onClick={() => handleRevoke(k)}>
                Revoke
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function BackupsAndExport() {
  const { data: me } = useMe()
  const toast = useToast()
  const [exporting, setExporting] = useState(false)
  const lastBackup = me?.kind === 'owner' ? me.last_backup_at : null

  async function handleExport() {
    if (exporting) return
    setExporting(true)
    try {
      const payload = await api.exportJson()
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `sidenote-export-${localDay(new Date())}.json`
      document.body.appendChild(link)
      link.click()
      link.remove()
      URL.revokeObjectURL(url)
      toast({ message: 'Exported JSON' })
    } catch (e) {
      toast({ message: e instanceof Error ? e.message : 'Could not export data' })
    } finally {
      setExporting(false)
    }
  }

  return (
    <section className="pf-margin-section">
      <Eyebrow render={<h3 />}>Backups &amp; export</Eyebrow>
      <div className="pf-switch-row">
        <span className="pf-desc" title={lastBackup ? when(lastBackup) : undefined}>
          {lastBackup ? `Last backup: ${ago(lastBackup)}` : 'No automatic backup yet'}
        </span>
        <Button size="sm" disabled={exporting} onClick={() => void handleExport()}>
          {exporting ? 'Exporting…' : 'Export JSON'}
        </Button>
      </div>
    </section>
  )
}

function HourSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: number
  options: number[]
  onChange: (hour: number) => void
}) {
  return (
    <Field className="pf-hour">
      <FieldLabel className="pf-hour-label">{label}</FieldLabel>
      <Select
        items={options.map((h) => ({ value: String(h), label: hourLabel(h) }))}
        value={String(value)}
        onValueChange={(next) => next != null && Number(next) !== value && onChange(Number(next))}
        presentation="auto"
      >
        <SelectTrigger className="ag-select-trigger">
          <SelectValue />
        </SelectTrigger>
        <SelectContent side="bottom" align="start" sideOffset={4} className="ag-select-content pf-hour-list">
          {options.map((h) => (
            <SelectItem key={h} value={String(h)} className="ag-select-item">
              <span>{hourLabel(h)}</span>
              <SelectItemIndicator className="ag-select-check">
                <Check size={12} />
              </SelectItemIndicator>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  )
}

/** A miniature sheet in a theme's own palette, so the choice reads before it's applied. */
function ThemeSwatch({ value }: { value: ThemeChoice }) {
  if (value === 'system') {
    return (
      <span className="pf-swatch pf-swatch-split" aria-hidden="true">
        <span className="pf-swatch-half" data-scheme="light">
          <SwatchSheet />
        </span>
        <span className="pf-swatch-half" data-scheme="dark">
          <SwatchSheet />
        </span>
      </span>
    )
  }
  return (
    <span className="pf-swatch" data-scheme={value === 'dark' ? 'dark' : 'light'} aria-hidden="true">
      <SwatchSheet />
    </span>
  )
}

function SwatchSheet() {
  return (
    <span className="pf-swatch-sheet">
      <span className="pf-swatch-line" data-w="title" />
      <span className="pf-swatch-line" />
      <span className="pf-swatch-line" data-w="short" />
      <span className="pf-swatch-line" data-accent />
    </span>
  )
}
