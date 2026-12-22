export type BreakMode = 'demo' | 'worst' | 'empty' | 'one'

export function readBreakMode(): BreakMode | null {
  if (!import.meta.env.DEV) return null
  const raw = new URLSearchParams(window.location.search).get('data')
  if (raw === 'demo' || raw === 'worst' || raw === 'empty' || raw === 'one') return raw
  return null
}
