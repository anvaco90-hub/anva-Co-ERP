import { useState, useRef } from 'react'
import { useClickOutside } from '../lib/useClickOutside'
import { Search, X, Package, CheckCircle2, Plus } from 'lucide-react'
import { formatIntQty } from '../lib/store'

export default function SearchableItemSelect({
  items = [],
  value = '',
  onChange,
  error = '',
  placeholder = 'พิมพ์ค้นหารหัส หรือชื่อพัสดุ...',
  required = false,
  filterAvailableOnly = false,
  disabledItemIds = [],
  onCreateNew,
  allowCustom = false, // พิมพ์ชื่อรายการใหม่ที่ยังไม่มีในระบบได้ (เหมือน BOQ / PR)
  customValue = '', // ชื่อรายการที่พิมพ์เอง (ไม่ได้ผูกกับ id ในสโตร์)
  onCustom,
}) {
  const [query, setQuery] = useState('')
  const [isOpen, setIsOpen] = useState(false)
  const containerRef = useRef(null)

  const selectedItem = items.find((i) => i.id === value)
  const customName = !selectedItem && allowCustom ? String(customValue || '').trim() : ''
  const trimmedQuery = query.trim()
  // active only: an inactive item's exact name must not hide the "use as new" option
  const hasExactMatch = items.some((it) => it.is_active !== false && (it.item_name || '').trim().toLowerCase() === trimmedQuery.toLowerCase())
  const showCustomOption = allowCustom && trimmedQuery && !hasExactMatch
  const useCustom = () => {
    onCustom?.(trimmedQuery)
    setIsOpen(false)
    setQuery('')
  }

  useClickOutside(containerRef, () => { setIsOpen(false) }, isOpen)

  const availableItems = (filterAvailableOnly
    ? items.filter((it) => Number(it.qty_on_hand || 0) > 0)
    : items
  ).filter((it) => it.is_active !== false && !disabledItemIds.includes(it.id)) // inactive items: not offered, but `selectedItem` above still shows them

  const filtered = query.trim()
    ? availableItems.filter(
        (it) =>
          (it.item_code || '').toLowerCase().includes(query.toLowerCase()) ||
          (it.item_name || '').toLowerCase().includes(query.toLowerCase()) ||
          (it.item_categories?.name || '').toLowerCase().includes(query.toLowerCase())
      )
    : availableItems

  const changeButton = (title) => (
    <button
      type="button"
      onClick={() => {
        onChange('')
        setQuery('')
        setIsOpen(true)
      }}
      className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-0.5 text-sm font-semibold text-slate-500 transition hover:text-rose-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:text-rose-400"
      title={title}
    >
      <X className="h-3.5 w-3.5" />
      <span>เปลี่ยน</span>
    </button>
  )

  return (
    <div ref={containerRef} className="relative w-full">
      {selectedItem ? (
        // กล่องแสดงวัสดุที่เลือก: บรรทัดเดียว สูงเท่าช่องกรอกอื่น ยอดคงเหลืออยู่ใต้กล่อง
        <>
          <div className="flex h-[38px] items-center justify-between gap-2 rounded-xl border border-emerald-500/80 dark:border-emerald-500/70 bg-emerald-50/90 dark:bg-slate-900/90 pl-2.5 pr-1 transition shadow-2xs">
            <div className="flex min-w-0 items-center gap-2" title={`${selectedItem.item_code || ''} ${selectedItem.item_name || ''}`}>
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span className="shrink-0 font-mono text-xs font-semibold text-emerald-800 dark:text-emerald-300">{selectedItem.item_code}</span>
              <span className="truncate text-sm font-bold text-slate-900 dark:text-white">{selectedItem.item_name}</span>
            </div>
            {changeButton('เปลี่ยนรายการวัสดุ')}
          </div>
          <div className="mt-1 text-xs text-slate-600 dark:text-slate-300">
            {selectedItem.qty_on_hand != null ? (
              <>คงเหลือในสโตร์: <b className="text-emerald-800 dark:text-emerald-400">{formatIntQty(selectedItem.qty_on_hand)}</b> {selectedItem.unit || ''}</>
            ) : (
              <>หน่วย: {selectedItem.unit || '-'}</>
            )}
          </div>
        </>
      ) : customName ? (
        // กล่องแสดงรายการที่พิมพ์เอง (ยังไม่มีในสโตร์)
        <>
          <div className="flex h-[38px] items-center justify-between gap-2 rounded-xl border border-amber-400/80 dark:border-amber-500/70 bg-amber-50/90 dark:bg-slate-900/90 pl-2.5 pr-1 transition shadow-2xs">
            <div className="flex min-w-0 items-center gap-2" title={customName}>
              <Plus className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <span className="truncate text-sm font-bold text-slate-900 dark:text-white">{customName}</span>
            </div>
            {changeButton('เปลี่ยนรายการ')}
          </div>
          <div className="mt-1 text-xs text-slate-600 dark:text-slate-400">รายการใหม่ ยังไม่มีในสโตร์</div>
        </>
      ) : (
        // กล่องค้นหาวัสดุ
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 dark:text-slate-500" />
          <input
            type="text"
            required={required}
            placeholder={placeholder}
            value={query}
            onFocus={() => setIsOpen(true)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || !allowCustom || !trimmedQuery) return
              e.preventDefault()
              const first = filtered.find((it) => !disabledItemIds.includes(it.id))
              if (showCustomOption && !first) useCustom()
              else if (first) {
                onChange(first.id)
                setIsOpen(false)
                setQuery('')
              }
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
            <div className="absolute left-0 right-0 top-full z-50 mt-1 max-h-64 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl animate-in fade-in zoom-in-95 duration-150">
              <div className="sticky top-0 z-10 px-3 py-2 text-xs font-bold text-slate-700 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 flex items-center justify-between">
                <span>พบ {filtered.length} รายการ</span>
                {query && <span>ค้นหา: "{query}"</span>}
              </div>

              {filtered.length === 0 ? (
                <div className="p-4 text-center text-sm text-slate-400 dark:text-slate-400 space-y-2">
                  <p>ไม่พบรายการวัสดุที่ค้นหา {query ? `"${query}"` : ''}</p>
                  {showCustomOption && (
                    <button type="button" onClick={useCustom} className="w-full text-left rounded-lg border border-dashed border-sky-300 bg-sky-50/60 px-3 py-2 hover:bg-sky-100/70 cursor-pointer flex items-center gap-2">
                      <Plus className="h-4 w-4 text-sky-600 shrink-0" />
                      <span className="min-w-0">
                        <span className="block font-bold text-sky-900">ใช้ "{trimmedQuery}" เป็นรายการใหม่</span>
                        <span className="block text-xs text-sky-700">กด Enter เพื่อใช้ชื่อนี้ ระบบจะเพิ่มเป็นรายการใหม่</span>
                      </span>
                    </button>
                  )}
                  {onCreateNew && !allowCustom && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsOpen(false)
                        onCreateNew(query)
                      }}
                      className="inline-flex items-center gap-1 rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white font-semibold text-sm px-3 py-1.5 transition shadow-xs cursor-pointer"
                    >
                      <span>+ ลงทะเบียนเป็นพัสดุใหม่ในสโตร์</span>
                    </button>
                  )}
                </div>
              ) : (
                <>
                  {filtered.slice(0, 60).map((it) => {
                    const isDisabled = disabledItemIds.includes(it.id)
                    return (
                      <button
                        key={it.id}
                        type="button"
                        disabled={isDisabled}
                        onClick={() => {
                          if (isDisabled) return
                          onChange(it.id)
                          setIsOpen(false)
                          setQuery('')
                        }}
                        className={`w-full text-left p-2.5 transition border-b border-slate-50 dark:border-slate-800 last:border-b-0 flex items-center justify-between ${
                          isDisabled
                            ? 'opacity-40 cursor-not-allowed bg-slate-100/60 dark:bg-slate-800/40'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800 group cursor-pointer'
                        }`}
                      >
                        <div className="min-w-0 pr-2">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className={`font-mono text-sm font-bold px-1.5 py-0.5 rounded transition ${
                              isDisabled
                                ? 'bg-slate-200 text-slate-500 dark:bg-slate-700 dark:text-slate-400'
                                : 'text-sky-800 dark:text-sky-300'
                            }`}>
                              {it.item_code}
                            </span>
                            <span className={`text-sm font-bold truncate ${isDisabled ? 'text-slate-400 dark:text-slate-500 line-through' : 'text-slate-900 dark:text-slate-100'}`}>
                              {it.item_name}
                            </span>
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 font-mono mt-0.5">
                            {it.qty_on_hand != null ? <>คงเหลือ: <b>{formatIntQty(it.qty_on_hand)}</b> {it.unit || ''}</> : <>หน่วย: {it.unit || '-'}</>}
                          </div>
                        </div>
                        {isDisabled ? (
                          <span className="text-xs text-slate-400 dark:text-slate-500 font-medium shrink-0">
                            (เลือกแล้ว)
                          </span>
                        ) : (
                          <span className="text-xs text-emerald-700 dark:text-emerald-400 font-bold group-hover:text-emerald-900 dark:group-hover:text-emerald-300 shrink-0">
                            เลือก ↵
                          </span>
                        )}
                      </button>
                    )
                  })}
                  {showCustomOption && (
                    <button type="button" onClick={useCustom} className="w-full text-left border-t border-dashed border-sky-300 bg-sky-50/60 px-3 py-2 hover:bg-sky-100/70 cursor-pointer flex items-center gap-2">
                      <Plus className="h-4 w-4 text-sky-600 shrink-0" />
                      <span className="min-w-0">
                        <span className="block text-sm font-bold text-sky-900">ใช้ "{trimmedQuery}" เป็นรายการใหม่</span>
                        <span className="block text-xs text-sky-700">ยังไม่มีในระบบ — เพิ่มเป็นรายการใหม่</span>
                      </span>
                    </button>
                  )}
                  {onCreateNew && !allowCustom && (
                    <div className="p-2 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/60 flex justify-center">
                      <button
                        type="button"
                        onClick={() => {
                          setIsOpen(false)
                          onCreateNew(query)
                        }}
                        className="text-sm font-semibold text-emerald-700 dark:text-emerald-400 hover:underline flex items-center gap-1 cursor-pointer py-1"
                      >
                        <span>+ ลงทะเบียนเป็นพัสดุใหม่ในสโตร์</span>
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}

      {error && <p className="mt-1 text-sm text-rose-600 font-medium">{error}</p>}
    </div>
  )
}

