import { useEffect, useRef, useState } from 'react'

type Handlers = Partial<Record<string, (e: KeyboardEvent) => void>>

function isTyping(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
}

/** Single-key shortcuts, ignored while typing or with a modifier held. */
export function useKeys(handlers: Handlers) {
  const ref = useRef(handlers)
  ref.current = handlers
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return
      const handler = ref.current[e.key]
      if (handler) {
        e.preventDefault()
        handler(e)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}

/**
 * True while a popover, menu, sheet or dialog is open. The toast region is a
 * manual popover that stays open even with no toasts showing, so it doesn't count.
 */
export function hasOpenOverlay() {
  return !!document.querySelector(
    '[popover]:popover-open:not([data-slot="toast-region"]), dialog[open]',
  )
}

const MAC = /Mac|iPhone|iPad/.test(navigator.platform)
/** The modifier that switches sections: ⌘ on a Mac, Ctrl elsewhere. */
export const MOD = MAC ? '⌘' : 'Ctrl+'
/** How long the modifier is held alone before its shortcuts are shown. */
const HINT_AFTER = 450

/**
 * ⌘1, ⌘2… go to the sections in order, and holding ⌘ on its own for a moment shows
 * which number is which. Returns whether the hints are showing.
 */
export function useSectionKeys(go: (() => void)[]) {
  const ref = useRef(go)
  ref.current = go
  const [hints, setHints] = useState(false)
  useEffect(() => {
    let timer = 0
    const hide = () => {
      clearTimeout(timer)
      setHints(false)
    }
    const held = (e: KeyboardEvent) => (MAC ? e.metaKey : e.ctrlKey) && !e.altKey && !e.shiftKey
    function onDown(e: KeyboardEvent) {
      if (e.key === (MAC ? 'Meta' : 'Control')) {
        clearTimeout(timer)
        if (!hasOpenOverlay()) timer = window.setTimeout(() => setHints(true), HINT_AFTER)
        return
      }
      hide()
      if (!held(e) || !/^[1-9]$/.test(e.key)) return
      const target = ref.current[Number(e.key) - 1]
      if (!target) return
      e.preventDefault()
      target()
    }
    function onUp(e: KeyboardEvent) {
      if (e.key === (MAC ? 'Meta' : 'Control')) hide()
    }
    window.addEventListener('keydown', onDown)
    window.addEventListener('keyup', onUp)
    window.addEventListener('blur', hide)
    window.addEventListener('pointerdown', hide)
    return () => {
      hide()
      window.removeEventListener('keydown', onDown)
      window.removeEventListener('keyup', onUp)
      window.removeEventListener('blur', hide)
      window.removeEventListener('pointerdown', hide)
    }
  }, [])
  return hints
}
