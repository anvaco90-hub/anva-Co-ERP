import { useState, useRef } from 'react'
import { useClickOutside } from '../lib/useClickOutside'
import { Search, X, Building2, CheckCircle2 } from 'lucide-react'

export default function SearchableProjectSelect({
  id = undefined,
  projects = [],
  value = '',
  onChange,
  error = '',
  placeholder = 'พิมพ์รหัส หรือชื่อโครงการเพื่อค้นหา...',
  required = false,
}) {
  const [query, setQuery] = useState('')
  const [isOpen, setIsOpen] = useState(false)
  const containerRef = useRef(null)

  const selectedProject = projects.find((p) => p.id === value)

  // ปิด dropdown เมื่อคลิกข้างนอก
  useClickOutside(containerRef, () => { setIsOpen(false) }, isOpen)

  const filtered = query.trim()
    ? projects.filter(
        (p) =>
          (p.project_code || '').toLowerCase().includes(query.toLowerCase()) ||
          (p.project_name || '').toLowerCase().includes(query.toLowerCase())
      )
    : projects

  return (
    <div ref={containerRef} className="relative w-full">
      {selectedProject ? (
        // กล่องแสดงโครงการที่เลือกแล้ว
        <div className="flex items-center justify-between h-[38px] rounded-xl border border-emerald-500/80 dark:border-emerald-500/60 bg-emerald-50/80 dark:bg-emerald-950/40 pl-2.5 pr-1 transition">
          <div className="flex items-center gap-2 min-w-0 pr-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <div className="min-w-0 truncate" title={`${selectedProject.project_code} ${selectedProject.project_name}`}>
              <span className="font-mono text-sm font-semibold text-emerald-950 dark:text-emerald-200 mr-1.5">
                {selectedProject.project_code}
              </span>
              <span className="text-sm sm:text-sm font-bold text-slate-900 dark:text-slate-100">
                {selectedProject.project_name}
              </span>
            </div>
          </div>
          <button
            id={id}
            type="button"
            onClick={() => {
              onChange('')
              setQuery('')
              setIsOpen(true)
            }}
            className="rounded-lg bg-white dark:bg-slate-800 p-1 text-slate-500 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-400 border border-emerald-200 dark:border-emerald-800 transition shrink-0 cursor-pointer text-sm font-semibold px-2 !py-0.5 flex items-center gap-1 shadow-2xs"
            title="เปลี่ยนโครงการ"
          >
            <X className="h-3.5 w-3.5" />
            <span>เปลี่ยน</span>
          </button>
        </div>
      ) : (
        // ช่องค้นหาโครงการ
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 dark:text-slate-500" />
          <input
            id={id}
            type="text"
            required={required}
            placeholder={placeholder}
            value={query}
            onFocus={(e) => {
              setIsOpen(true)
              e.target.select()
            }}
            onChange={(e) => {
              setQuery(e.target.value)
              setIsOpen(true)
            }}
            className={`w-full rounded-xl border pl-9 pr-8 py-2 text-sm sm:text-sm font-semibold text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none transition shadow-2xs ${
              error
                ? 'border-rose-400 bg-rose-50/30 dark:bg-rose-950/20 focus:border-rose-600'
                : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/15 dark:focus:border-emerald-500'
            }`}
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:text-slate-400 dark:hover:text-slate-200"
            >
              
            </button>
          )}

          {/* Dropdown ผลการค้นหา */}
          {isOpen && (
            <div className="absolute left-0 right-0 top-full z-50 mt-1 max-h-60 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl animate-in fade-in zoom-in-95 duration-150">
              <div className="sticky top-0 z-10 px-3 py-2 text-xs font-bold text-slate-700 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 flex items-center justify-between">
                <span>เลือกโครงการ ({filtered.length} รายการ)</span>
                {query && <span>ผลการค้นหา: "{query}"</span>}
              </div>

              {filtered.length === 0 ? (
                <div className="p-4 text-center text-sm text-slate-400 dark:text-slate-400">
                  ไม่พบโครงการที่ค้นหา
                </div>
              ) : (
                filtered.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      onChange(p.id)
                      setIsOpen(false)
                      setQuery('')
                    }}
                    className="w-full text-left p-2.5 hover:bg-slate-50 dark:hover:bg-slate-800 transition border-b border-slate-50 dark:border-slate-800 last:border-b-0 flex items-center justify-between group cursor-pointer"
                  >
                    <div className="min-w-0 pr-2">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-xs font-semibold text-sky-800 dark:text-sky-300">
                          {p.project_code}
                        </span>
                        <span className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                          {p.project_name}
                        </span>
                        {p.status === 'on_hold' && (
                          <span className="shrink-0 rounded-full bg-rose-100 px-2 py-0.5 text-xs font-semibold text-rose-700 dark:bg-rose-950/70 dark:text-rose-300">ระงับชั่วคราว</span>
                        )}
                      </div>
                    </div>
                    <span className="text-xs text-slate-400 dark:text-slate-400 font-semibold group-hover:text-emerald-700 dark:group-hover:text-emerald-400 shrink-0">
                      เลือก ↵
                    </span>
                  </button>
                ))
              )}
            </div>
          )}
        </div>
      )}

      {error && <p className="mt-1 text-sm text-rose-600 font-medium">{error}</p>}
    </div>
  )
}

