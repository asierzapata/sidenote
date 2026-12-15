// App updates: notices when the server is running a newer build of the web app than the one
// this window loaded, and swaps it in without closing the app.
//
// Each build writes its id into the bundle and into /version.json (served no-cache). A long
// running window (an installed PWA, a pinned tab) keeps its old JavaScript in memory, so it
// asks for /version.json when it comes back to the front, when the live stream reconnects
// (a deploy restarts the server) and every 15 minutes. When the ids differ it reloads the
// next time the window is out of sight, or at once if the user presses Reload in the toast.
// It never reloads on its own while text is being written. Preferences shows the same state
// (useUpdateStatus), so a missed toast still leaves a way to check and reload by hand. While
// Preferences is open the toast steps aside, since the Version section says the same.

import { useEffect, useSyncExternalStore } from 'react'

import { useDismissToast, useToast } from '../components/Toast'
import { readBreakMode } from './breakFixtures'
import { refreshWorker } from './offline'

declare const __SIDENOTE_BUILD__: string

/** The build this window is running. */
export const currentBuild = __SIDENOTE_BUILD__

const TOAST_ID = 'sidenote-update'
const CHECK_EVERY_MS = 15 * 60_000
/** Don't ask more often than this, however many triggers fire at once. */
const MIN_GAP_MS = 10_000
/** Out of focus (another app in front) this long counts as out of sight. */
const AWAY_MS = 60_000

let waiting = false
let lastCheck = 0
const listeners = new Set<() => void>()

/** What Preferences shows: the build the server serves, and when that was last asked. */
export type UpdateStatus = {
  waiting: boolean
  /** The build the server serves, once known. */
  latest: string | null
  checking: boolean
  /** When the server last answered, ms since epoch; 0 if it hasn't yet. */
  checkedAt: number
  /** The last check failed (offline, mid-deploy). */
  failed: boolean
}

let panelOpen = false
const panelListeners = new Set<() => void>()

/** Preferences is showing the update state, so the toast shouldn't. */
export function setUpdatePanelOpen(open: boolean) {
  if (open === panelOpen) return
  panelOpen = open
  for (const listener of panelListeners) listener()
}

let status: UpdateStatus = { waiting: false, latest: null, checking: false, checkedAt: 0, failed: false }
const statusListeners = new Set<() => void>()

function setStatus(patch: Partial<UpdateStatus>) {
  status = { ...status, ...patch }
  for (const listener of statusListeners) listener()
}

/** Whether a newer build is waiting to be loaded. */
export const updateWaiting = () => waiting

/** The update state, kept current while the component is mounted. */
export function useUpdateStatus(): UpdateStatus {
  return useSyncExternalStore(
    (listener) => {
      statusListeners.add(listener)
      return () => statusListeners.delete(listener)
    },
    () => status,
  )
}

/** When a build was made, read from its id (base-36 milliseconds, then a random suffix). */
export function buildTime(build: string): Date | null {
  const ms = parseInt(build.split('-')[0] ?? '', 36)
  return Number.isFinite(ms) && ms > 0 ? new Date(ms) : null
}

/** Loads the newer build now. */
export function reloadApp() {
  // The service worker serves the saved shell, so it has to fetch the new one first.
  refreshWorker().then(() => window.location.reload())
}

/** Asks the server which build it serves. Safe to call often. */
export async function checkForUpdate(force = false): Promise<boolean> {
  if (import.meta.env.DEV || waiting) return waiting
  const now = Date.now()
  if (!force && now - lastCheck < MIN_GAP_MS) return waiting
  lastCheck = now
  setStatus({ checking: true })
  try {
    const res = await fetch('/version.json', { cache: 'no-store' })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const { build } = (await res.json()) as { build?: string }
    if (build && build !== currentBuild) waiting = true
    setStatus({ checking: false, failed: false, checkedAt: Date.now(), latest: build ?? null, waiting })
    if (waiting) for (const listener of listeners) listener()
  } catch {
    // Offline or mid-deploy: the next trigger asks again.
    setStatus({ checking: false, failed: true })
  }
  return waiting
}

/** Text the user is writing that a reload would throw away. */
function writing(): boolean {
  const active = document.activeElement
  if (active instanceof HTMLElement && active.isContentEditable) return true
  if (active instanceof HTMLInputElement && active.value.trim()) return true
  for (const field of document.querySelectorAll<HTMLTextAreaElement>('textarea')) {
    if (field.value.trim()) return true
  }
  for (const field of document.querySelectorAll<HTMLElement>('[contenteditable="true"]')) {
    if (field.textContent?.trim()) return true
  }
  return false
}

const reload = reloadApp

/** Watches for a new build while signed in, and loads it when it won't interrupt. */
export function useUpdateWatcher() {
  const toast = useToast()
  const dismiss = useDismissToast()

  useEffect(() => {
    if (import.meta.env.DEV || readBreakMode()) return
    let awayTimer: ReturnType<typeof setTimeout> | undefined

    const reloadIfAway = () => {
      if (!waiting || writing()) return
      const hidden = document.visibilityState === 'hidden'
      const away = !document.hasFocus()
      if (hidden || away) reload()
    }

    const showToast = () => {
      if (panelOpen) return dismiss(TOAST_ID)
      toast({
        id: TOAST_ID,
        message: 'A new version of Sidenote is ready.',
        action: { label: 'Reload', onAction: reload },
        duration: Infinity,
      })
    }
    const onFound = () => {
      if (document.visibilityState === 'hidden') return reloadIfAway()
      showToast()
    }
    // Opening Preferences hides the toast; closing it without reloading brings it back.
    const onPanel = () => {
      if (waiting) showToast()
    }
    listeners.add(onFound)
    panelListeners.add(onPanel)

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') reloadIfAway()
      else checkForUpdate()
    }
    const onFocus = () => {
      clearTimeout(awayTimer)
      checkForUpdate()
    }
    const onBlur = () => {
      clearTimeout(awayTimer)
      awayTimer = setTimeout(reloadIfAway, AWAY_MS)
    }
    const onOnline = () => checkForUpdate()

    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('focus', onFocus)
    window.addEventListener('blur', onBlur)
    window.addEventListener('online', onOnline)
    const interval = setInterval(() => {
      checkForUpdate().then((found) => {
        if (found) reloadIfAway()
      })
    }, CHECK_EVERY_MS)
    checkForUpdate(true)

    return () => {
      listeners.delete(onFound)
      panelListeners.delete(onPanel)
      clearTimeout(awayTimer)
      clearInterval(interval)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('online', onOnline)
    }
  }, [toast, dismiss])
}
