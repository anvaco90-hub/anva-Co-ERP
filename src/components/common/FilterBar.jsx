import { Search } from 'lucide-react'

/**
 * แถบตัวกรองบนการ์ดตาราง: แท็บสถานะ (ซ้าย) · ช่องค้นหา + ตัวกรองอื่นใน children (ขวา) · ช่วงวันที่ (บรรทัดล่าง)
 */
export default function FilterBar({ tabs = null, search, onSearch, placeholder = 'ค้นหา...', dateFilter = null, children }) {
  return (
    <div className="space-y-2 border-b border-slate-200 p-2 text-sm dark:border-slate-700">
      <div className="flex flex-wrap items-center gap-2">
        {tabs}
        {onSearch && (
          <div className="relative w-full sm:ml-auto sm:w-64">
            <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => onSearch(e.target.value)}
              placeholder={placeholder}
              aria-label={placeholder}
              className="h-9 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-sm focus:border-emerald-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800"
            />
          </div>
        )}
        {children}
      </div>
      {dateFilter}
    </div>
  )
}
