// One toast at a time, bottom right (bottom centre on phones), with an optional Undo.

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'

interface Toast {
  message: string
  undo?: () => void
}

const ToastContext = createContext<(t: Toast) => void>(() => {})

export const useToast = () => useContext(ToastContext)

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toast, setToast] = useState<Toast | null>(null)
  const timer = useRef<number | undefined>(undefined)

  const show = useCallback((t: Toast) => {
    window.clearTimeout(timer.current)
    setToast(t)
    timer.current = window.setTimeout(() => setToast(null), 6000)
  }, [])

  useEffect(() => () => window.clearTimeout(timer.current), [])

  return (
    <ToastContext.Provider value={show}>
      {children}
      <div className="toast-region" role="status" aria-live="polite">
        {toast && (
          <div className="toast">
            <span>{toast.message}</span>
            {toast.undo && (
              <button
                type="button"
                className="toast-undo"
                onClick={() => {
                  toast.undo?.()
                  setToast(null)
                }}
              >
                Undo
              </button>
            )}
          </div>
        )}
      </div>
    </ToastContext.Provider>
  )
}
