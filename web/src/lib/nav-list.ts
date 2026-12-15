export interface NavList {
  ids: number[]
  label: string
}

const NAV_LIST_KEY = 'sidenote.nav-list'
const SCROLL_KEY_PREFIX = 'sidenote.scroll.'

export function setNavList(ids: number[], label: string) {
  const unique: number[] = []
  const seen = new Set<number>()
  for (const id of ids) {
    if (Number.isFinite(id) && !seen.has(id)) {
      seen.add(id)
      unique.push(id)
    }
  }
  try {
    sessionStorage.setItem(NAV_LIST_KEY, JSON.stringify({ ids: unique, label }))
  } catch {
    // ignore storage failures in private browsing
  }
}

export function getNavList(): NavList | null {
  try {
    const raw = JSON.parse(sessionStorage.getItem(NAV_LIST_KEY) ?? 'null') as Partial<NavList> | null
    if (!raw || !Array.isArray(raw.ids) || typeof raw.label !== 'string') return null
    const ids = raw.ids.filter((id): id is number => typeof id === 'number' && Number.isFinite(id))
    return ids.length > 0 ? { ids, label: raw.label } : null
  } catch {
    return null
  }
}

export function getSavedScroll(entryId: number): number | null {
  try {
    const raw = sessionStorage.getItem(`${SCROLL_KEY_PREFIX}${entryId}`)
    if (raw === null) return null
    const n = Number(raw)
    return Number.isFinite(n) && n > 0 ? n : null
  } catch {
    return null
  }
}

export function saveScroll(entryId: number, top: number) {
  try {
    if (top <= 0) sessionStorage.removeItem(`${SCROLL_KEY_PREFIX}${entryId}`)
    else sessionStorage.setItem(`${SCROLL_KEY_PREFIX}${entryId}`, String(Math.round(top)))
  } catch {
    // ignore storage failures
  }
}
