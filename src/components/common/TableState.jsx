import { AlertCircle, Loader2, RotateCcw } from 'lucide-react'

/**
 * แถวสถานะของตาราง วางใน <tbody> ครอบแถวข้อมูล: กำลังโหลด / โหลดพลาด / ว่าง / แถวจริง
 * error แสดงเสมอแม้มีแถวเดิมอยู่ เพื่อไม่ให้ "โหลดพลาด" ดูเหมือน "ไม่มีข้อมูล"
 */
export default function TableState({ cols, loading = false, error = '', onRetry, isEmpty = false, emptyText = 'ไม่พบรายการ', children }) {
  return (
    <>
      {error && (
        <tr>
          <td colSpan={cols} className="px-3 py-1.5">
            <div role="alert" className="flex flex-wrap items-center justify-center gap-2 text-sm font-semibold text-rose-700 dark:text-rose-300">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>โหลดข้อมูลไม่สำเร็จ: {error}</span>
              {onRetry && (
                <button type="button" onClick={onRetry} disabled={loading} className="inline-flex items-center gap-1 rounded-lg border border-rose-300 px-2.5 py-1 text-xs hover:bg-rose-50 disabled:opacity-50 dark:border-rose-800 cursor-pointer">
                  <RotateCcw className="h-3.5 w-3.5" /> ลองใหม่
                </button>
              )}
            </div>
          </td>
        </tr>
      )}
      {isEmpty && loading && (
        <tr>
          <td colSpan={cols} className="erp-empty">
            <span role="status" className="inline-flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> กำลังโหลดข้อมูล...</span>
          </td>
        </tr>
      )}
      {isEmpty && !loading && !error && <tr><td colSpan={cols} className="erp-empty">{emptyText}</td></tr>}
      {!isEmpty && children}
    </>
  )
}
