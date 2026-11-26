import { useEffect, type ReactElement } from 'react'
import { useWorkbench } from '../store'

export default function Toast(): ReactElement | null {
  const toast = useWorkbench((s) => s.toast)
  const dismiss = useWorkbench((s) => s.dismissToast)

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => dismiss(), 4200)
    return () => window.clearTimeout(timer)
  }, [toast, dismiss])

  if (!toast) return null

  return (
    <div className="toast" key={toast.id} onClick={() => dismiss()}>
      <span className="toast-mark" aria-hidden>
        !
      </span>
      <span className="toast-text">{toast.text}</span>
    </div>
  )
}
