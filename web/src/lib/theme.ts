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

export function applyThemeMeta(choice: ThemeChoice) {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')
  if (meta) {
    meta.content = choice === 'system' ? 'light dark' : choice
  }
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
  applyThemeMeta(choice)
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
