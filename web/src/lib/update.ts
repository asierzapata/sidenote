// App updates: notices when the server is running a newer build of the web app than the one
// this window loaded, and swaps it in without closing the app.
//
// Each build writes its id into the bundle and into /version.json (served no-cache). A long
// running window (an installed PWA, a pinned tab) keeps its old JavaScript in memory, so it
// asks for /version.json when it comes back to the front, when the live stream reconnects
// (a deploy restarts the server) and every 15 minutes. When the ids differ it reloads the
// next time the window is out of sight, or at once if the user presses Reload in the toast.
// It never reloads on its own while text is being written.

import { useEffect } from 'react'

import { useToast } from '../components/Toast'
import { readBreakMode } from './breakFixtures'

declare const __SIDENOTE_BUILD__: string

/** The build this window is running. */
export const currentBuild = __SIDENOTE_BUILD__

const CHECK_EVERY_MS = 15 * 60_000
/** Don't ask more often than this, however many triggers fire at once. */
const MIN_GAP_MS = 10_000
/** Out of focus (another app in front) this long counts as out of sight. */
const AWAY_MS = 60_000

let waiting = false
let lastCheck = 0
const listeners = new Set<() => void>()

/** Whether a newer build is waiting to be loaded. */
export const updateWaiting = () => waiting

/** Asks the server which build it serves. Safe to call often. */
export async function checkForUpdate(force = false): Promise<boolean> {
  if (import.meta.env.DEV || waiting) return waiting
  const now = Date.now()
  if (!force && now - lastCheck < MIN_GAP_MS) return waiting
  lastCheck = now
  try {
    const res = await fetch('/version.json', { cache: 'no-store' })
    if (!res.ok) return false
    const { build } = (await res.json()) as { build?: string }
    if (build && build !== currentBuild) {
      waiting = true
      for (const listener of listeners) listener()
    }
  } catch {
    // Offline or mid-deploy: the next trigger asks again.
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

function reload() {
  window.location.reload()
}

/** Watches for a new build while signed in, and loads it when it won't interrupt. */
export function useUpdateWatcher() {
  const toast = useToast()

  useEffect(() => {
    if (import.meta.env.DEV || readBreakMode()) return
    let awayTimer: ReturnType<typeof setTimeout> | undefined

    const reloadIfAway = () => {
      if (!waiting || writing()) return
      const hidden = document.visibilityState === 'hidden'
      const away = !document.hasFocus()
      if (hidden || away) reload()
    }

    const onFound = () => {
      if (document.visibilityState === 'hidden') return reloadIfAway()
      toast({
        id: 'sidenote-update',
        message: 'A new version of Sidenote is ready.',
        action: { label: 'Reload', onAction: reload },
        duration: Infinity,
      })
    }
    listeners.add(onFound)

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
      clearTimeout(awayTimer)
      clearInterval(interval)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('online', onOnline)
    }
  }, [toast])
}
