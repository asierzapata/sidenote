// Color-scheme override persisted in localStorage and reflected in <meta name="color-scheme">.
// 'system' removes the stored override so the page follows the OS preference automatically.

import { useEffect, useState } from 'react'

export type ThemeChoice = 'system' | 'light' | 'dark'

const STORAGE_KEY = 'color-scheme'

function readStored(): ThemeChoice {
  try {
    const v = localStorage.getItem(STORAGE_KEY)
    if (v === 'light' || v === 'dark') return v
  } catch {
    // Storage blocked: fall back to system.
  }
  return 'system'
}

// The canvas colour at the top of the page, which the status bar and browser chrome
// should match: --l-theme-color / --d-theme-color in tokens.css. index.html ships the same values in
// its theme-color metas for the first paint; scripts/design-tokens.mjs --check keeps them
// equal.
function canvasColour(scheme: 'light' | 'dark'): string {
  return getComputedStyle(document.documentElement)
    .getPropertyValue(scheme === 'light' ? '--l-theme-color' : '--d-theme-color')
    .trim()
}

export function applyThemeMeta(choice: ThemeChoice) {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')
  if (meta) {
    meta.content = choice === 'system' ? 'light dark' : choice
  }
  // index.html ships one theme-color per prefers-color-scheme. An override pins both
  // to the chosen theme (so Dark on a light-mode phone gets a dark status bar);
  // 'system' puts each back on its own scheme.
  const metas = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')
  metas.forEach((m, i) => {
    const scheme: 'light' | 'dark' =
      m.dataset.scheme === 'dark' || m.dataset.scheme === 'light'
        ? m.dataset.scheme
        : i === 0
          ? 'light'
          : 'dark'
    m.dataset.scheme = scheme
    // Without the stylesheet yet, keep what index.html shipped.
    const colour = canvasColour(choice === 'system' ? scheme : choice)
    if (colour) m.content = colour
  })
}

export function initTheme() {
  applyThemeMeta(readStored())
}

export function setThemeChoice(choice: ThemeChoice) {
  try {
    if (choice === 'system') localStorage.removeItem(STORAGE_KEY)
    else localStorage.setItem(STORAGE_KEY, choice)
  } catch {
    // Still apply to the current page even if persistence fails.
  }
  const root = document.documentElement
  root.classList.add('no-transitions')
  applyThemeMeta(choice)
  void root.offsetHeight
  requestAnimationFrame(() => root.classList.remove('no-transitions'))
  window.dispatchEvent(new CustomEvent('sidenote-theme-change', { detail: choice }))
}

export function useTheme() {
  const [choice, setChoice] = useState<ThemeChoice>(() => readStored())
  const [systemDark, setSystemDark] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: dark)').matches : false,
  )

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onMq = (e: MediaQueryListEvent) => setSystemDark(e.matches)
    mq.addEventListener('change', onMq)

    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY || e.key === null) {
        const next = readStored()
        setChoice(next)
        applyThemeMeta(next)
      }
    }
    const onCustom = () => setChoice(readStored())

    window.addEventListener('storage', onStorage)
    window.addEventListener('sidenote-theme-change', onCustom)
    return () => {
      mq.removeEventListener('change', onMq)
      window.removeEventListener('storage', onStorage)
      window.removeEventListener('sidenote-theme-change', onCustom)
    }
  }, [])

  return {
    choice,
    systemScheme: systemDark ? ('dark' as const) : ('light' as const),
    setTheme: (next: ThemeChoice) => {
      setThemeChoice(next)
      setChoice(next)
    },
  }
}
