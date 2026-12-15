// Unsaved text, kept in localStorage so closing a sheet, navigating away, refreshing or the
// phone killing the app doesn't lose it. A draft is removed when it is saved, cancelled or
// emptied.

import { useEffect, useState } from 'react'

const PREFIX = 'sidenote.draft.'

export function readDraft<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(PREFIX + key)
    return raw === null ? null : (JSON.parse(raw) as T)
  } catch {
    return null
  }
}

export function writeDraft(key: string, value: unknown) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value))
  } catch {
    // Storage full or blocked: the draft lasts as long as the page.
  }
}

export function clearDraft(key: string) {
  try {
    localStorage.removeItem(PREFIX + key)
  } catch {
    // Nothing to clear.
  }
}

/** State that survives reloads under `key`. `isEmpty` values are removed from storage. */
export function usePersisted<T>(key: string, fallback: T, isEmpty: (value: T) => boolean) {
  const [state, setState] = useState(() => ({ key, value: readDraft<T>(key) ?? fallback }))
  let current = state
  if (state.key !== key) {
    current = { key, value: readDraft<T>(key) ?? fallback }
    setState(current)
  }

  useEffect(() => {
    if (isEmpty(current.value)) clearDraft(current.key)
    else writeDraft(current.key, current.value)
  }, [current.key, current.value]) // eslint-disable-line react-hooks/exhaustive-deps

  const set = (next: T | ((prev: T) => T)) =>
    setState((s) => ({ key: s.key, value: typeof next === 'function' ? (next as (prev: T) => T)(s.value) : next }))
  return [current.value, set] as const
}

/** A text draft: `const [text, setText] = useDraft('capture')`. */
export const useDraft = (key: string) => usePersisted<string>(key, '', (v) => !v.trim())
