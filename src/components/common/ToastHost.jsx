import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { subscribeToast } from '../../lib/toast'

const STYLE = {
  error: 'border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/80 dark:text-rose-200',
  success: 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/80 dark:text-emerald-200',
  info: 'border-slate-300 bg-white text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100',
}
const MAX_VISIBLE = 4

/** Renders toasts raised by toast(). Mount once near the app root. Errors stay longer (8s) than other messages (4s). */
export default function ToastHost() {
  const [items, setItems] = useState([])

  const dismiss = (id) => setItems((prev) => prev.filter((t) => t.id !== id))

  useEffect(() => subscribeToast((t) => {
    setItems((prev) => [...prev, t].slice(-MAX_VISIBLE))
    setTimeout(() => dismiss(t.id), t.type === 'error' ? 8000 : 4000)
  }), [])

  if (items.length === 0) return null
  return (
    <div className="fixed right-4 top-4 z-[110] flex w-full max-w-sm flex-col gap-2" aria-live="polite">
      {items.map((t) => (
        <div
          key={t.id}
          role={t.type === 'error' ? 'alert' : 'status'}
          className={`flex items-start gap-2 whitespace-pre-line rounded-xl border px-3 py-2 text-sm shadow-lg ${STYLE[t.type] || STYLE.info}`}
        >
          <span className="flex-1">{t.text}</span>
          <button type="button" aria-label="ปิดข้อความ" onClick={() => dismiss(t.id)} className="shrink-0 cursor-pointer opacity-60 hover:opacity-100">
            <X className="h-4 w-4" />
          </button>
        </div>
      ))}
    </div>
  )
}
