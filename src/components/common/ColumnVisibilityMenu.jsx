import { useState } from 'react'
import { SlidersHorizontal } from 'lucide-react'
import Button from './Button'

/**
 * ปุ่ม "เลือกแสดง/ซ่อนคอลัมน์" แบบเดียวกับ ListToolbar (คอลัมน์ว่างในตารางที่คอลัมน์เยอะเกินจอ
 * ไม่มี ListToolbar ของตัวเอง เช่น BOQList, AdjustStock ประวัติ) ไม่จำสถานะข้ามการโหลดหน้า เหมือนต้นแบบ.
 * columns: [{ key, label, visible }]
 */
export default function ColumnVisibilityMenu({ columns, onToggle }) {
  const [open, setOpen] = useState(false)
  if (!columns?.length) return null
  return (
    <div className="relative">
      <Button
        variant="ghost"
        size="sm"
        icon={<SlidersHorizontal className="h-3.5 w-3.5" />}
        onClick={(e) => {
          e.stopPropagation()
          setOpen((v) => !v)
        }}
        tooltip="เลือกแสดง/ซ่อนคอลัมน์"
      >
        คอลัมน์
      </Button>
      {open && (
        <>
          <div className="fixed inset-0 z-20" onClick={() => setOpen(false)} />
          <div
            onClick={(e) => e.stopPropagation()}
            className="absolute right-0 mt-1 w-56 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl p-2 z-30 text-sm space-y-1.5"
          >
            <div className="font-bold text-xs text-slate-400 dark:text-slate-500 uppercase tracking-wider px-1">
              แสดงคอลัมน์
            </div>
            {columns.map((col) => (
              <label
                key={col.key}
                className="flex items-center gap-2 px-1 py-1 rounded hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer text-slate-700 dark:text-slate-200"
              >
                <input
                  type="checkbox"
                  checked={col.visible !== false}
                  onChange={() => onToggle(col.key)}
                  className="rounded border-slate-300 dark:border-slate-600 text-emerald-600 accent-emerald-600 focus:ring-emerald-500/30"
                />
                <span>{col.label}</span>
              </label>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
