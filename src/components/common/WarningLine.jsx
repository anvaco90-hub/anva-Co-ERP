import { AlertTriangle } from 'lucide-react'

/** One-line warning under a field. It never blocks saving; an empty text renders nothing. */
export default function WarningLine({ text = '', className = '' }) {
  if (!text) return null
  return (
    <p role="status" className={`flex items-center gap-1.5 text-sm font-medium text-amber-700 dark:text-amber-400 ${className}`}>
      <AlertTriangle className="h-4 w-4 shrink-0" />
      <span>{text} (ยังบันทึกได้)</span>
    </p>
  )
}
