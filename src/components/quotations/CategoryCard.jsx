import { ChevronDown, ChevronUp } from 'lucide-react'
import { baht } from '../../lib/projects'

// การ์ดหมวดแบบเดียวกับหน้ารายละเอียด BOQ: เลขหมวด จำนวนรายการ ยอดรวม พับ/ขยายได้
export default function CategoryCard({ no, name, count, total, leading = null, open, onToggle, children }) {
  return (
    <div className="overflow-hidden rounded-2xl border border-slate-300 bg-white shadow-xs dark:border-slate-600 dark:bg-slate-900">
      <div className="flex flex-wrap items-center gap-2.5 border-b border-slate-300 bg-slate-50/90 px-4 py-2.5 dark:border-slate-600 dark:bg-slate-800/80">
        {leading}
        <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-sky-600 font-mono text-sm font-black text-white">{no}</span>
        <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">{name}</h3>
        <span className="rounded-full border border-slate-300 bg-white px-2 py-0.5 text-sm text-slate-500 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-400">
          {count} รายการ
        </span>
        <span className="ml-auto text-sm text-slate-500 dark:text-slate-400">
          รวมเฉพาะหมวดนี้: <b className="tabular-nums text-slate-900 dark:text-slate-100">฿{baht(total)}</b>
        </span>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-label={`${open ? 'ย่อ' : 'ขยาย'}หมวด ${name}`}
          className="flex h-6 w-6 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-600 cursor-pointer dark:border-slate-600 dark:bg-slate-900 dark:text-slate-300"
        >
          {open ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        </button>
      </div>
      {open && (
        <>
          {children}
          <div className="border-t border-slate-300 bg-slate-50/70 px-4 py-2 text-right text-sm text-slate-500 dark:border-slate-600 dark:bg-slate-800/60 dark:text-slate-400">
            รวมเฉพาะหมวด ({name}): <b className="ml-2 tabular-nums text-slate-900 dark:text-slate-100">฿{baht(total)}</b>
          </div>
        </>
      )}
    </div>
  )
}
