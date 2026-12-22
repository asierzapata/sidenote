// Preferences: a drawer from the right edge (a bottom sheet on phones) with appearance swatches,
// notification levels per device, my day's hours, the timezone, the app version, and sign out.

import { AlertDialog, AlertDialogActions, AlertDialogBackdrop, AlertDialogClose, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from '../design-system/primitives/Dialog/AlertDialog'
import { Button } from '../design-system/primitives/Button/Button'
import { Drawer, DrawerBackdrop, DrawerCloseButton, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from '../design-system/primitives/Drawer/Drawer'
import { Radio, RadioGroup } from '@ui-sdk/react/radio'
import { SegmentedControl, SegmentedControlItem } from '../design-system/primitives/SegmentedControl/SegmentedControl'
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
import { useToast } from './Toast'
import { Eyebrow } from '../design-system/primitives/Eyebrow/Eyebrow'
import { Group, GroupRow } from '../design-system/patterns/Group/Group'
import { Select, SelectTrigger, SelectContent, SelectItem } from '../design-system/primitives/Select/Select'
import { Field, FieldLabel } from '../design-system/primitives/Field/Field'
import { Input } from '../design-system/primitives/Input/Input'
import { Switch } from '../design-system/primitives/Switch/Switch'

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

  const [removingSub, setRemovingSub] = useState<PushSubscriptionRecord | null>(null)
  const [removingBusy, setRemovingBusy] = useState(false)

  const removeOther = async (sub: PushSubscriptionRecord) => {
    if (removingBusy) return
    setRemovingBusy(true)
    try {
      await api<void>('DELETE', `/push/subscriptions/${sub.id}`)
      setSubs((prev) => (prev ?? []).filter((s) => s.id !== sub.id))
      setRemovingSub(null)
      toast({ message: `Removed ${sub.user_agent || 'device'}` })
    } catch (e) {
      toast({ message: e instanceof Error ? e.message : 'Could not remove device' })
    } finally {
      setRemovingBusy(false)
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
        <DrawerBackdrop />
        <DrawerContent className="pf-margin" initialFocus="content">
          <DrawerHeader className="pf-margin-head">
            <DrawerTitle>Preferences</DrawerTitle>
            <DrawerDescription className="visually-hidden">Appearance, notifications, my day, timezone, version, and session</DrawerDescription>
            <DrawerCloseButton aria-label="Close preferences" />
          </DrawerHeader>

          <div className="pf-margin-body">
            <Group label="Appearance">
              <GroupRow
                title={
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
                }
              />
            </Group>

            <Group label="Notifications" footnote={note ?? (support.kind === 'ready' ? (here ? LEVEL[here.level].desc : 'Not set up on this device yet') : undefined)}>
              {support.kind === 'ready' && (
                <GroupRow
                  title={<span id="pf-level-label">This device</span>}
                  control={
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
                  }
                />
              )}
              {pushError && (
                <GroupRow
                  role="alert"
                  title={pushError}
                  control={
                    <Button variant="quiet" size="sm" voice="label" onClick={() => loadPush()}>
                      Retry
                    </Button>
                  }
                />
              )}
              {others.map((d) => (
                <GroupRow
                  key={d.id}
                  title={<span title={d.user_agent || undefined}>{d.user_agent || 'Subscribed device'}</span>}
                  description={`${LEVEL[d.level].name} · ${d.last_ok_at ? `delivered ${ago(d.last_ok_at)}` : `added ${ago(d.created_at)}`}`}
                  control={
                    <Button variant="quiet" size="sm" voice="label" disabled={removingBusy} onClick={() => setRemovingSub(d)}>
                      Remove
                    </Button>
                  }
                />
              ))}
            </Group>

            <MyDay />

            <WeeklyLookback />

            <CaptureDeviceKeys open={open} />

            <BackupsAndExport />

            <Group label="Timezone" footnote="Synced from this device.">
              <GroupRow title="Timezone" value={tz} />
            </Group>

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

      <AlertDialog open={!!removingSub} onOpenChange={(next) => !next && setRemovingSub(null)}>
        <AlertDialogBackdrop />
        <AlertDialogContent>
          <AlertDialogTitle>Remove {removingSub?.user_agent || 'this device'}?</AlertDialogTitle>
          <AlertDialogDescription>
            This device will stop receiving push notifications from Sidenote until you turn them back on there.
          </AlertDialogDescription>
          <AlertDialogActions>
            <AlertDialogClose render={<Button variant="quiet" size="sm" />}>Cancel</AlertDialogClose>
            <Button
              tone="danger"
              size="sm"
              disabled={removingBusy}
              onClick={() => removingSub && void removeOther(removingSub)}
            >
              {removingBusy ? 'Removing…' : 'Remove'}
            </Button>
          </AlertDialogActions>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogBackdrop />
        <AlertDialogContent>
          <AlertDialogTitle>Sign out of Sidenote here?</AlertDialogTitle>
          <AlertDialogDescription>
            This browser forgets your owner key. You'll need it to sign back in; your agents keep posting.
          </AlertDialogDescription>
          <AlertDialogActions>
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
          </AlertDialogActions>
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
    <Group label="Version" footnote={<span role="status" data-update={status.waiting ? 'ready' : undefined}>{line}</span>}>
      <GroupRow
        title="Built"
        value={dev ? 'dev' : built(currentBuild)}
        control={
          status.waiting ? (
            <Button variant="primary" size="sm" onClick={reloadApp}>
              Reload
            </Button>
          ) : (
            !dev && (
              <Button variant="quiet" size="sm" voice="label" disabled={status.checking} onClick={() => void checkForUpdate(true)}>
                Check now
              </Button>
            )
          )
        }
      />
    </Group>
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
    <Group label="My day" footnote="Due tasks start asking in the morning. Snooze offers this evening and tomorrow morning.">
      <GroupRow
        title="Morning"
        control={
          <HourSelect
            label="Morning"
            value={hours.morning_hour}
            options={HOURS.filter((h) => h < hours.evening_hour)}
            onChange={(h) => set({ morning_hour: h })}
          />
        }
      />
      <GroupRow
        title="Evening"
        control={
          <HourSelect
            label="Evening"
            value={hours.evening_hour}
            options={HOURS.filter((h) => h > hours.morning_hour)}
            onChange={(h) => set({ evening_hour: h })}
          />
        }
      />
    </Group>
  )
}

function WeeklyLookback() {
  const { data: me } = useMe()
  const save = useSetWeeklyDigest()
  const toast = useToast()
  const enabled = me?.kind === 'owner' ? me.weekly_digest_enabled : false

  return (
    <Group label="Weekly look-back">
      <GroupRow
        title="Sunday summary"
        description="File a Sunday evening summary of the week"
        control={
          <Switch
            aria-label="Sunday summary"
            checked={enabled}
            disabled={save.isPending || me?.kind !== 'owner'}
            onCheckedChange={(next) =>
              save.mutate(next, {
                onError: (e) => toast({ message: e instanceof Error ? e.message : 'Could not save' }),
              })
            }
          />
        }
      />
    </Group>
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

  const [revokingKey, setRevokingKey] = useState<DeviceKey | null>(null)

  function handleRevoke(key: DeviceKey) {
    action.mutate(
      { kind: 'revoke', id: key.id },
      {
        onSuccess: () => {
          setRevokingKey(null)
          setMinted((cur) => (cur?.key.id === key.id ? null : cur))
          toast({ message: `Revoked ${key.name}` })
        },
        onError: (err) => toast({ message: err.message }),
      },
    )
  }

  return (
    <>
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

      <Group
        label="Capture device keys"
        footnote="Capture-only tokens for phones, Shortcuts, or scripts. They can only file new entries."
      >
        {error && (
          <GroupRow
            role="alert"
            title={error.message}
            control={
              <Button variant="quiet" size="sm" voice="label" onClick={() => refetch()}>
                Retry
              </Button>
            }
          />
        )}
        {deviceKeys?.map((k) => (
          <GroupRow
            key={k.id}
            title={<span title={k.name} dir="auto">{k.name}</span>}
            description={k.last_used_at ? `used ${ago(k.last_used_at)}` : `created ${ago(k.created_at)}`}
            control={
              <Button variant="quiet" size="sm" voice="label" tone="danger" disabled={action.isPending} onClick={() => setRevokingKey(k)}>
                Revoke
              </Button>
            }
          />
        ))}
        <GroupRow
          title={
            <form className="pf-key-form" onSubmit={handleCreate}>
              <Field className="pf-key-field">
                <FieldLabel className="visually-hidden">New capture key name</FieldLabel>
                <Input value={name} placeholder="New capture key (e.g. iPhone Shortcuts)" onValueChange={setName} />
              </Field>
              <Button type="submit" variant="primary" size="sm" disabled={!name.trim() || action.isPending}>
                Create
              </Button>
            </form>
          }
        />
      </Group>
      <AlertDialog open={!!revokingKey} onOpenChange={(next) => !next && setRevokingKey(null)}>
        <AlertDialogBackdrop />
        <AlertDialogContent>
          <AlertDialogTitle>Revoke {revokingKey?.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            Any Shortcut or script using this token will stop working right away. This can't be undone.
          </AlertDialogDescription>
          <AlertDialogActions>
            <AlertDialogClose render={<Button variant="quiet" size="sm" />}>Cancel</AlertDialogClose>
            <Button
              tone="danger"
              size="sm"
              disabled={action.isPending}
              onClick={() => revokingKey && handleRevoke(revokingKey)}
            >
              {action.isPending ? 'Revoking…' : 'Revoke'}
            </Button>
          </AlertDialogActions>
        </AlertDialogContent>
      </AlertDialog>
    </>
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
    <Group label="Backups & export">
      <GroupRow
        title={<span title={lastBackup ? when(lastBackup) : undefined}>{lastBackup ? `Last backup: ${ago(lastBackup)}` : 'No automatic backup yet'}</span>}
        control={
          <Button size="sm" disabled={exporting} onClick={() => void handleExport()}>
            {exporting ? 'Exporting…' : 'Export JSON'}
          </Button>
        }
      />
    </Group>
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
    <Select
      items={options.map((h) => ({ value: String(h), label: hourLabel(h) }))}
      value={String(value)}
      onValueChange={(next) => next != null && Number(next) !== value && onChange(Number(next))}
    >
      <SelectTrigger aria-label={label} />
      <SelectContent className="pf-hour-list">
        {options.map((h) => (
          <SelectItem key={h} value={String(h)}>{hourLabel(h)}</SelectItem>
        ))}
      </SelectContent>
    </Select>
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
