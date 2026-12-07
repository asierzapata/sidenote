import {
  createToaster,
  Toast,
  ToastAction,
  ToastRegion,
  ToastTitle,
} from '@ui-sdk/react/toast'
import { createContext, useCallback, useContext, useEffect, useState } from 'react'

interface ToastMessage {
  message: string
  undo?: () => void
  /** Another button in place of Undo. */
  action?: { label: string; onAction: () => void }
  /** Shows a toast with this id once, updating it instead of stacking a copy. */
  id?: string
  /** In ms; `Infinity` keeps it until it's dismissed. */
  duration?: number
}

const ToastContext = createContext<(t: ToastMessage) => void>(() => {})

const DismissContext = createContext<(id: string) => void>(() => {})

export const useToast = () => useContext(ToastContext)

/** Closes the toast shown with this id, if it's showing. */
export const useDismissToast = () => useContext(DismissContext)

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toaster] = useState(() => createToaster({ duration: 5500 }))

  useEffect(() => () => { toaster.dismiss() }, [toaster])

  const show = useCallback(
    (t: ToastMessage) => {
      const action = t.action ?? (t.undo ? { label: 'Undo', onAction: t.undo } : undefined)
      toaster(t.message, { action, id: t.id, duration: t.duration })
    },
    [toaster],
  )
  const dismiss = useCallback((id: string) => toaster.dismiss(id), [toaster])

  return (
    <ToastContext.Provider value={show}>
      <DismissContext.Provider value={dismiss}>
        {children}
        <ToastRegion toaster={toaster} side="bottom" align="end" className="toast-region">
          {(item) => (
            <Toast className="toast">
              <ToastTitle className="toast-title" />
              {item.action && <ToastAction className="toast-undo" />}
            </Toast>
          )}
        </ToastRegion>
      </DismissContext.Provider>
    </ToastContext.Provider>
  )
}
