import { AlertCircle, RotateCcw } from 'lucide-react'

/** แถบบอกว่าโหลดข้อมูลไม่สำเร็จ + ปุ่มลองใหม่ (ไม่มี error = ไม่แสดง) ตารางเดี่ยวใช้ TableState แทนได้ */
export default function LoadError({ error, onRetry, loading = false }) {
  if (!error) return null
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300">
      <AlertCircle className="h-4 w-4 shrink-0" />
      <span className="min-w-0 flex-1">โหลดข้อมูลไม่สำเร็จ รายการและยอดในหน้านี้อาจไม่ครบ: {error}</span>
      {onRetry && (
        <button type="button" onClick={() => onRetry()} disabled={loading} className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-rose-300 bg-white px-2.5 py-1 text-xs text-rose-800 transition hover:bg-rose-100 disabled:opacity-50 dark:border-rose-800 dark:bg-slate-900 dark:text-rose-300 dark:hover:bg-slate-800 cursor-pointer">
          <RotateCcw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> ลองใหม่
        </button>
      )}
    </div>
  )
}
