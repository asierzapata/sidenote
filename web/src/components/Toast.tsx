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
}

const ToastContext = createContext<(t: ToastMessage) => void>(() => {})

export const useToast = () => useContext(ToastContext)

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toaster] = useState(() => createToaster({ duration: 5500 }))

  useEffect(() => () => { toaster.dismiss() }, [toaster])

  const show = useCallback(
    (t: ToastMessage) => {
      toaster(t.message, t.undo ? { action: { label: 'Undo', onAction: t.undo } } : undefined)
    },
    [toaster],
  )

  return (
    <ToastContext.Provider value={show}>
      {children}
      <ToastRegion toaster={toaster} side="bottom" align="end" className="toast-region">
        {(item) => (
          <Toast className="toast">
            <ToastTitle className="toast-title" />
            {item.action && <ToastAction className="toast-undo" />}
          </Toast>
        )}
      </ToastRegion>
    </ToastContext.Provider>
  )
}
