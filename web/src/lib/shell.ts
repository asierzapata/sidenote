import { createContext, useContext } from 'react'

/** What the app shell lets a page open: the ⌘K palette and the Preferences drawer. */
export interface ShellContextValue {
  openPalette: () => void
  openPrefs: () => void
}

export const ShellContext = createContext<ShellContextValue>({
  openPalette: () => {},
  openPrefs: () => {},
})

export const useShell = () => useContext(ShellContext)
