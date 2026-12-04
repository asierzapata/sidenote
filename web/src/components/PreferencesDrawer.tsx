// Preferences dialog: Appearance (System / Paper Light / Warm Charcoal Dark),
// Urgent Push Notifications (moved out of Agents), Timezone, and Sign Out.
// Uses native <dialog closedby="any"> with Safari coordinate-check fallback.

import { useEffect, useRef, useState } from 'react'

import { api, type PushSubscriptionRecord } from '../lib/api'
import { forgetKey } from '../lib/auth'
import { ago } from '../lib/format'
import { currentBrowserEndpoint, disablePushOnThisDevice, enablePushOnThisDevice, pushSupport } from '../lib/push'
import { useTheme, type ThemeChoice } from '../lib/theme'
import { Close } from './Icons'
import { useToast } from './Toast'

type Props = {
  open: boolean
  onClose: () => void
}

export function PreferencesModal({ open, onClose }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const { choice, systemScheme, setTheme } = useTheme()
  const toast = useToast()
  const [support, setSupport] = useState(() => pushSupport())
  const [subs, setSubs] = useState<PushSubscriptionRecord[] | null>(null)
  const [endpoint, setEndpoint] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open) {
      if (!dialog.open) dialog.showModal()
    } else if (dialog.open) {
      dialog.close()
    }
  }, [open])

  // Safari fallback for closedby="any" light dismiss.
  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return
    const onClick = (e: MouseEvent) => {
      if (e.target !== dialog) return
      const rect = dialog.getBoundingClientRect()
      const inside =
        rect.top <= e.clientY &&
        e.clientY <= rect.top + rect.height &&
        rect.left <= e.clientX &&
        e.clientX <= rect.left + rect.width
      if (!inside) dialog.close()
    }
    dialog.addEventListener('click', onClick)
    return () => dialog.removeEventListener('click', onClick)
  }, [])

  useEffect(() => {
    if (!open) return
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
  }, [open])

  const here = subs?.find((s) => s.endpoint === endpoint) ?? null
  const others = (subs ?? []).filter((s) => s.endpoint !== endpoint)

  const togglePush = async () => {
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

  const themes: { value: ThemeChoice; label: string; hint?: string }[] = [
    { value: 'system', label: 'System', hint: `Currently ${systemScheme}` },
    { value: 'light', label: 'Paper' },
    { value: 'dark', label: 'Charcoal' },
  ]

  return (
    <dialog
      ref={dialogRef}
      className="paper-dialog prefs-dialog"
      aria-labelledby="prefs-title"
      onClose={onClose}
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className="dialog-head">
        <div>
          <div className="eyebrow">Workspace</div>
          <h2 id="prefs-title" className="dialog-title">Preferences</h2>
        </div>
        <button type="button" className="icon-btn" aria-label="Close preferences" onClick={onClose}>
          <Close size={16} />
        </button>
      </div>

      <div className="prefs-body">
        <section className="prefs-section">
          <div className="prefs-label">Appearance</div>
          <div className="segmented" role="radiogroup" aria-label="Color theme">
            {themes.map((t) => (
              <button
                key={t.value}
                type="button"
                role="radio"
                aria-checked={choice === t.value}
                className="segmented-btn"
                data-active={choice === t.value || undefined}
                onClick={() => setTheme(t.value)}
              >
                <span>{t.label}</span>
                {t.hint && <span className="segmented-hint">{t.hint}</span>}
              </button>
            ))}
          </div>
        </section>

        <section className="prefs-section">
          <div className="prefs-row">
            <div>
              <div className="prefs-label">Urgent push notifications</div>
              <p className="prefs-desc">Only urgent entries push — when filed, re-raised, or when a snooze ends.</p>
            </div>
            {support.kind === 'ready' && (
              <button
                type="button"
                className={here ? 'pill pill-quiet' : 'pill pill-primary'}
                disabled={busy || subs === null}
                onClick={togglePush}
              >
                {here ? 'Turn off' : 'Enable'}
              </button>
            )}
          </div>

          {support.kind === 'ios-browser' && (
            <p className="prefs-note">On iPhone, add Sidenote to your Home Screen first, then open it from there to enable push.</p>
          )}
          {support.kind === 'denied' && (
            <p className="prefs-note">Notifications are blocked for Sidenote in this browser's settings.</p>
          )}
          {support.kind === 'unsupported' && (
            <p className="prefs-note">This browser doesn't support web push notifications.</p>
          )}

          {others.length > 0 && (
            <ul className="push-devices">
              {others.map((s) => (
                <li key={s.id} className="push-device">
                  <span className="meta-strong">{s.user_agent || 'Subscribed device'}</span>
                  <span className="push-device-meta">
                    {s.last_ok_at ? `Last delivered ${ago(s.last_ok_at)}` : `Added ${ago(s.created_at)}`}
                  </span>
                  <button type="button" className="pill pill-quiet pill-small" onClick={() => removeOther(s)}>
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="prefs-section prefs-row">
          <div>
            <div className="prefs-label">Timezone</div>
            <p className="prefs-desc">Synced automatically from this device.</p>
          </div>
          <code className="prefs-tz">{tz}</code>
        </section>

        <section className="prefs-section prefs-row">
          <div>
            <div className="prefs-label">Session</div>
            <p className="prefs-desc">You will need your owner key to sign back in.</p>
          </div>
          <button
            type="button"
            className="pill pill-quiet pill-danger"
            onClick={() => {
              if (confirm('Sign out of Sidenote in this browser? You will need the owner key to sign in again.')) {
                onClose()
                forgetKey()
              }
            }}
          >
            Sign out
          </button>
        </section>
      </div>
    </dialog>
  )
}
