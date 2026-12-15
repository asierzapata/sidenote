// Offline support: registers the service worker (public/sw.js), which keeps the app shell and
// the latest Today so the installed app opens on a weak or missing connection, and tells
// whether the connection is up (for the shell's quiet indicator).

import { useEffect, useState, useSyncExternalStore } from 'react'

/** Starts the service worker. Not in development, where Vite owns every request. */
export function registerWorker() {
  if (import.meta.env.DEV || !('serviceWorker' in navigator)) return
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {})
  })
}

/** Asks for the newest worker, so a reload after an update gets the new shell, not the old one. */
export async function refreshWorker() {
  if (!('serviceWorker' in navigator)) return
  try {
    const reg = await navigator.serviceWorker.getRegistration('/sw.js')
    await Promise.race([reg?.update(), new Promise((r) => setTimeout(r, 4_000))])
    const waiting = reg?.waiting ?? reg?.installing
    if (waiting) {
      await new Promise<void>((resolve) => {
        const done = () => waiting.state === 'activated' && resolve()
        waiting.addEventListener('statechange', done)
        done()
        setTimeout(resolve, 4_000)
      })
    }
  } catch {
    // Offline: reload with what is cached.
  }
}

/** Drops what the worker saved of the owner's data (on sign out). */
export function forgetCachedData() {
  if ('caches' in window) caches.delete('sidenote-data').catch(() => {})
}

const listeners = new Set<() => void>()
let live = false

/** Called by the live stream as it opens and drops. */
export function setStreamUp(up: boolean) {
  if (up === live) return
  live = up
  listeners.forEach((l) => l())
}

function subscribe(l: () => void) {
  listeners.add(l)
  window.addEventListener('online', l)
  window.addEventListener('offline', l)
  return () => {
    listeners.delete(l)
    window.removeEventListener('online', l)
    window.removeEventListener('offline', l)
  }
}

const SETTLE_MS = 2_500

/** `offline` when the browser says so, `reconnecting` when the live stream has been down for a
 * moment, otherwise null. The moment keeps a normal start or a blip from flashing a notice. */
export function useConnection(): 'offline' | 'reconnecting' | null {
  const offline = useSyncExternalStore(subscribe, () => !navigator.onLine)
  const up = useSyncExternalStore(subscribe, () => live)
  const [settled, setSettled] = useState(false)

  useEffect(() => {
    if (up && !offline) {
      setSettled(false)
      return
    }
    const t = setTimeout(() => setSettled(true), SETTLE_MS)
    return () => clearTimeout(t)
  }, [up, offline])

  if (offline) return 'offline'
  return !up && settled ? 'reconnecting' : null
}
