// The keys this browser holds, one per space, and which space is active. This is the only
// module that touches the key's storage.

import { useSyncExternalStore } from 'react'

export interface SavedSpace {
  name: string
  key: string
}

interface State {
  spaces: SavedSpace[]
  active: string | null
}

const STORAGE_KEY = 'sidenote.spaces'
const EMPTY: State = { spaces: [], active: null }

function read(): State {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return EMPTY
    const parsed = JSON.parse(raw) as State
    return Array.isArray(parsed.spaces) ? parsed : EMPTY
  } catch {
    return EMPTY
  }
}

let state = read()
const listeners = new Set<() => void>()

function write(next: State) {
  state = next
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Private mode or storage blocked: the key lasts until the tab closes.
  }
  listeners.forEach((l) => l())
}

// Another tab added or forgot a space.
window.addEventListener('storage', (e) => {
  if (e.key === STORAGE_KEY) {
    state = read()
    listeners.forEach((l) => l())
  }
})

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function activeSpace(): SavedSpace | null {
  return state.spaces.find((s) => s.name === state.active) ?? null
}

export function useSpaces() {
  const snapshot = useSyncExternalStore(subscribe, () => state)
  return {
    spaces: snapshot.spaces,
    active: snapshot.spaces.find((s) => s.name === snapshot.active) ?? null,
  }
}

/** Saves a key the server has accepted, and switches to its space. */
export function saveSpace(space: SavedSpace) {
  write({
    spaces: [...state.spaces.filter((s) => s.name !== space.name), space].sort((a, b) =>
      a.name.localeCompare(b.name),
    ),
    active: space.name,
  })
}

export function switchSpace(name: string) {
  if (state.spaces.some((s) => s.name === name)) write({ ...state, active: name })
}

/** Removes the key from this browser. Other devices and agents are unaffected. */
export function forgetSpace(name: string) {
  const spaces = state.spaces.filter((s) => s.name !== name)
  write({ spaces, active: state.active === name ? (spaces[0]?.name ?? null) : state.active })
}
