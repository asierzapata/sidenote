// The owner key this browser holds. The only module that touches its storage.

import { useSyncExternalStore } from 'react'

import { forgetCachedData } from './offline'

const STORAGE_KEY = 'sidenote.key'

function read(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
}

let key = read()
const listeners = new Set<() => void>()

function set(next: string | null) {
  key = next
  try {
    if (next) localStorage.setItem(STORAGE_KEY, next)
    else localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Private mode or storage blocked: the key lasts until the tab closes.
  }
  listeners.forEach((l) => l())
}

// Signed in or out in another tab.
window.addEventListener('storage', (e) => {
  if (e.key === STORAGE_KEY) {
    key = read()
    listeners.forEach((l) => l())
  }
})

export function ownerKey(): string | null {
  return key
}

export function useOwnerKey(): string | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => key,
  )
}

export const saveKey = (next: string) => set(next)

/** Removes the key from this browser. Other devices and agents are unaffected. */
export const forgetKey = () => {
  set(null)
  forgetCachedData()
}
