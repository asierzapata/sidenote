import { useEffect, useRef } from 'react'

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
