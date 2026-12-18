import { useState, useRef, useEffect, useMemo, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { Search, X, ChevronDown, Check, Plus, Trash2 } from 'lucide-react'

/**
 * SearchableSelect / Combobox Component
 * ช่วยให้ผู้ใช้สามารถ "พิมพ์ค้นหาแล้วเจอทันที ไม่ต้องเลื่อนหาใน Dropdown ยาวๆ"
 * และรองรับการพิมพ์ค่าใหม่เอง (allowCustom)
 */
export default function SearchableSelect({
  id = undefined,
  options = [], // [{ value, label, subLabel, badge, keywords }] or ['string', ...]
  value = '',
  onChange,
  onCustomChange,
  placeholder = 'พิมพ์เพื่อค้นหา หรือเลือกจากรายการ...',
  allowCustom = false,
  customPlaceholder = 'กด Enter เพื่อใช้ข้อความนี้',
  customLabel = (text) => `ใช้ "${text}" เป็นค่าใหม่ (พิมพ์เอง)`,
  error = '',
  disabled = false,
  icon: Icon = null,
  className = '',
  size = 'md', // 'sm' | 'md'
  placement = 'auto', // 'auto' | 'top' | 'bottom'
  emptyActionLabel = '',
  onEmptyAction = null,
  onDeleteOption = null, // (opt) => void แสดงไอคอนลบท้ายรายการที่ opt.deletable เมื่อเมาส์ชี้
  maxOptions = Infinity, // จำกัดจำนวนที่แสดงต่อครั้ง สำหรับรายการยาว (พิมพ์ค้นหาเพื่อดูที่เหลือ)
}) {
  const [isOpen, setIsOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [highlightedIndex, setHighlightedIndex] = useState(0)
  const [menuStyle, setMenuStyle] = useState(null)
  const containerRef = useRef(null)
  const menuRef = useRef(null)
  const inputRef = useRef(null)
  const optionRefs = useRef([])

  const updatePosition = useCallback(() => {
    if (!containerRef.current) return
    const rect = containerRef.current.getBoundingClientRect()
    const vw = window.innerWidth
    const vh = window.innerHeight
    const pad = 12
    const gap = 6

    const width = Math.min(
      Math.max(rect.width, vw >= 768 ? 340 : rect.width),
      vw - pad * 2
    )
    const left = Math.max(pad, Math.min(rect.left, vw - width - pad))

    const spaceBelow = Math.max(0, vh - rect.bottom - pad - gap)
    const spaceAbove = Math.max(0, rect.top - pad - gap)

    const shouldDropUp =
      placement === 'top'
        ? true
        : placement === 'bottom'
          ? false
          : spaceBelow < 200 && spaceAbove > spaceBelow

    const availableSpace = shouldDropUp ? spaceAbove : spaceBelow
    const maxHeight = Math.max(140, Math.min(288, availableSpace))

    setMenuStyle(
      shouldDropUp
        ? { left, width, bottom: vh - rect.top + gap, maxHeight }
        : { left, width, top: rect.bottom + gap, maxHeight }
    )
  }, [placement])

  // อัปเดตตำแหน่ง Portal Dropdown เมื่อเปิด, เลื่อนหน้าจอ (ทุก scroll container), หรือปรับขนาดหน้าจอ
  useEffect(() => {
    if (!isOpen) {
      setMenuStyle(null)
      return undefined
    }
    updatePosition()
    window.addEventListener('scroll', updatePosition, true)
    window.addEventListener('resize', updatePosition)
    return () => {
      window.removeEventListener('scroll', updatePosition, true)
      window.removeEventListener('resize', updatePosition)
    }
  }, [isOpen, updatePosition])

  // Normalize options to support both [{value, label}] and simple ['string'] arrays
  const normalizedOptions = useMemo(() => {
    return (options || []).map((opt) => {
      if (opt == null) return { value: '', label: '-' }
      if (typeof opt === 'string' || typeof opt === 'number') {
        return { value: String(opt), label: String(opt) }
      }
      return opt
    })
  }, [options])

  // หารายการที่ตรงกับ value ปัจจุบัน
  const selectedOption = useMemo(() => {
    return normalizedOptions.find((opt) => String(opt.value ?? '') === String(value ?? ''))
  }, [normalizedOptions, value])

  // ปิด dropdown เมื่อคลิกข้างนอก (รองรับ Portal menu)
  useEffect(() => {
    if (!isOpen) return undefined
    const handleOutside = (e) => {
      if (containerRef.current?.contains(e.target) || menuRef.current?.contains(e.target)) return
      setIsOpen(false)
      setQuery('')
    }
    document.addEventListener('mousedown', handleOutside)
    return () => document.removeEventListener('mousedown', handleOutside)
  }, [isOpen])

  // กรองรายการตาม query
  const filteredOptions = useMemo(() => {
    if (!query.trim()) return normalizedOptions.slice(0, maxOptions)
    const q = query.toLowerCase().trim()
    return normalizedOptions.filter((opt) => {
      const matchLabel = String(opt.label || '').toLowerCase().includes(q)
      const matchSub = String(opt.subLabel || '').toLowerCase().includes(q)
      const matchBadge = String(opt.badge || '').toLowerCase().includes(q)
      const matchKeywords = String(opt.keywords || '').toLowerCase().includes(q)
      return matchLabel || matchSub || matchBadge || matchKeywords
    }).slice(0, maxOptions)
  }, [normalizedOptions, query, maxOptions])

  // รีเซ็ต highlight index เมื่อผลการค้นหาเปลี่ยน
  useEffect(() => {
    setHighlightedIndex(0)
  }, [filteredOptions])

  // เลื่อนรายการที่ไฮไลต์ให้มองเห็นเมื่อใช้ลูกศร ↑ ↓
  useEffect(() => {
    if (!isOpen) return
    optionRefs.current[highlightedIndex]?.scrollIntoView({ block: 'nearest' })
  }, [highlightedIndex, isOpen])

  const handleSelect = (opt) => {
    onChange(opt.value, opt)
    setIsOpen(false)
    setQuery('')
  }

  const handleSelectCustom = (customText) => {
    if (!customText.trim()) return
    if (onCustomChange) {
      onCustomChange(customText.trim())
    } else {
      onChange(customText.trim(), { value: customText.trim(), label: customText.trim(), isCustom: true })
    }
    setIsOpen(false)
    setQuery('')
  }

  const handleClear = (e) => {
    e.stopPropagation()
    onChange('', null)
    if (onCustomChange) onCustomChange('')
    setQuery('')
    setIsOpen(true)
    setTimeout(() => inputRef.current?.focus(), 50)
  }

  const handleKeyDown = (e) => {
    if (disabled) return

    if (!isOpen) {
      if (e.key === 'ArrowDown' || e.key === 'Enter') {
        setIsOpen(true)
        e.preventDefault()
      }
      return
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault()
      const maxIndex = allowCustom && query.trim() ? filteredOptions.length : filteredOptions.length - 1
      setHighlightedIndex((prev) => (prev < maxIndex ? prev + 1 : 0))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      const maxIndex = allowCustom && query.trim() ? filteredOptions.length : filteredOptions.length - 1
      setHighlightedIndex((prev) => (prev > 0 ? prev - 1 : maxIndex))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (allowCustom && query.trim() && highlightedIndex === filteredOptions.length) {
        handleSelectCustom(query)
      } else if (filteredOptions[highlightedIndex]) {
        handleSelect(filteredOptions[highlightedIndex])
      } else if (allowCustom && query.trim()) {
        handleSelectCustom(query)
      }
    } else if (e.key === 'Escape') {
      setIsOpen(false)
      setQuery('')
    }
  }

  const isExactMatch = useMemo(() => {
    if (!query.trim()) return false
    return filteredOptions.some((o) => String(o.label).toLowerCase().trim() === query.toLowerCase().trim())
  }, [filteredOptions, query])

  return (
    <div ref={containerRef} className={`relative w-full ${className}`}>
      {/* ส่วน Input แสดงผล / ค้นหา */}
      <div
        className={`relative flex items-center rounded-lg border bg-white dark:bg-slate-900 transition shadow-2xs ${
          disabled
            ? 'bg-slate-100 dark:bg-slate-800 cursor-not-allowed border-slate-200 dark:border-slate-700'
            : isOpen
            ? 'border-emerald-500 dark:border-emerald-500 ring-2 ring-emerald-500/15'
            : error || selectedOption?.danger
            ? 'border-rose-400 bg-rose-50/20 dark:bg-rose-950/20'
            : 'border-slate-300 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-600'
        }`}
      >
        {Icon && (
          <div className="pl-3 text-slate-400 dark:text-slate-400 shrink-0">
            <Icon className="h-4 w-4" />
          </div>
        )}

        <div className="flex-1 min-w-0 flex items-center">
          {isOpen ? (
            <input
              id={id}
              ref={inputRef}
              type="text"
              disabled={disabled}
              className={`w-full bg-transparent focus:outline-none placeholder:text-slate-400 dark:placeholder:text-slate-500 text-slate-900 dark:text-slate-100 ${
                size === 'sm' ? 'px-2 py-1.5 text-sm' : 'px-3 py-2 text-sm sm:text-sm'
              }`}
              placeholder={
                selectedOption && selectedOption.label && String(selectedOption.label).toLowerCase() !== 'null'
                  ? `ค้นหา (เลือกอยู่: ${selectedOption.badge ? `${selectedOption.badge} · ` : ''}${selectedOption.label})`
                  : placeholder
              }
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                if (allowCustom && onCustomChange) {
                  onCustomChange(e.target.value)
                }
              }}
              onKeyDown={handleKeyDown}
              autoFocus
            />
          ) : (
            <button
              id={id}
              type="button"
              disabled={disabled}
              onClick={() => {
                if (!disabled) {
                  setIsOpen(true)
                  setTimeout(() => inputRef.current?.focus(), 50)
                }
              }}
              className={`w-full text-left cursor-pointer flex items-center justify-between min-w-0 disabled:cursor-not-allowed ${
                size === 'sm' ? 'px-2 py-1.5' : 'px-3 py-2'
              }`}
            >
              {selectedOption ? (
                <span className="flex items-center gap-1.5 min-w-0 pr-1">
                  {selectedOption.badge && (
                    <span className="font-mono text-xs font-semibold text-sky-800 dark:text-sky-300 shrink-0">
                      {selectedOption.badge}
                    </span>
                  )}
                  <span className={`font-semibold text-slate-900 dark:text-slate-100 truncate ${size === 'sm' ? 'text-sm' : 'text-sm sm:text-sm'}`}>
                    {selectedOption.label && String(selectedOption.label).toLowerCase() !== 'null'
                      ? selectedOption.label
                      : (selectedOption.badge || '-')}
                  </span>
                  {selectedOption.subLabel && String(selectedOption.subLabel).toLowerCase() !== 'null' && (
                    <span className="text-xs text-slate-400 dark:text-slate-400 truncate hidden sm:inline">
                      · {selectedOption.subLabel}
                    </span>
                  )}
                  {selectedOption.danger && <DangerPill text={selectedOption.danger} />}
                </span>
              ) : value && allowCustom ? (
                <span className="flex items-center gap-1.5 min-w-0 pr-1">
                  <span className="font-mono text-xs font-semibold text-amber-800 dark:text-amber-300 shrink-0">
                    พิมพ์เอง
                  </span>
                  <span className={`font-semibold text-slate-900 dark:text-slate-100 truncate ${size === 'sm' ? 'text-sm' : 'text-sm sm:text-sm'}`}>
                    {value}
                  </span>
                </span>
              ) : (
                <span className={`text-slate-400 dark:text-slate-400 truncate ${size === 'sm' ? 'text-sm' : 'text-sm sm:text-sm'}`}>
                  {placeholder}
                </span>
              )}
            </button>
          )}
        </div>

        {/* ปุ่มล้างค่า หรือ ลูกศร dropdown */}
        <div className="flex items-center pr-2 gap-1 shrink-0">
          {(value || query) && !disabled && (
            <button
              type="button"
              onClick={handleClear}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 transition cursor-pointer dark:text-slate-500"
              title="ล้างค่า"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              if (!disabled) {
                setIsOpen((prev) => !prev)
                if (!isOpen) setTimeout(() => inputRef.current?.focus(), 50)
              }
            }}
            className="rounded-lg p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition cursor-pointer dark:text-slate-500"
          >
            <ChevronDown className={`h-4 w-4 transition-transform duration-150 ${isOpen ? 'rotate-180 text-emerald-600 dark:text-emerald-400' : ''}`} />
          </button>
        </div>
      </div>

      {/* Dropdown ผลการค้นหา - แสดงผ่าน Portal แบบ fixed เพื่อรองรับทุกตำแหน่งและไม่ถูกตัดขอบเมื่อเลื่อนหรืออยู่ในกรอบ overflow */}
      {isOpen && menuStyle && createPortal(
        <div
          ref={menuRef}
          style={{
            position: 'fixed',
            left: `${menuStyle.left}px`,
            width: `${menuStyle.width}px`,
            maxHeight: `${menuStyle.maxHeight}px`,
            ...(menuStyle.top !== undefined ? { top: `${menuStyle.top}px` } : { bottom: `${menuStyle.bottom}px` }),
          }}
          className="z-[9999] overflow-y-auto overscroll-contain rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl animate-in fade-in zoom-in-95 duration-100"
        >
          <div className="sticky top-0 z-20 flex items-center justify-between border-b border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-3 py-2 text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 opacity-100 shadow-xs">
            <span>
              {query.trim() ? `ผลการค้นหา (${filteredOptions.length})` : `รายการทั้งหมด (${options.length})`}
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400 lowercase font-normal">
              พิมพ์เพื่อกรอง หรือใช้ลูกศร ↑ ↓ Enter
            </span>
          </div>

          {/* รายการตัวเลือกที่ค้นหาเจอ */}
          <div className="p-1 space-y-0.5">
            {filteredOptions.length === 0 && !allowCustom && (
              <div className="py-5 px-4 text-center text-sm text-slate-500 dark:text-slate-400 space-y-2">
                <Search className="mx-auto h-5 w-5 text-slate-300 dark:text-slate-600" />
                <div>
                  <p className="font-semibold text-slate-700 dark:text-slate-200">ไม่พบรายการที่ตรงกับ "{query}"</p>
                  <p className="text-xs text-slate-400 dark:text-slate-400 mt-0.5">ลองพิมพ์ค้นหาด้วยคำอื่น หรือคลิกทางเลือกด้านล่าง</p>
                </div>
                {emptyActionLabel && onEmptyAction && (
                  <button
                    type="button"
                    onClick={() => {
                      onEmptyAction()
                      setIsOpen(false)
                      setQuery('')
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-50 dark:bg-sky-950/70 text-sky-800 dark:text-sky-300 border border-sky-300 dark:border-sky-800 hover:bg-sky-100 dark:hover:bg-sky-900/60 font-semibold text-sm cursor-pointer shadow-xs transition"
                  >
                    <span>{emptyActionLabel}</span>
                  </button>
                )}
              </div>
            )}

            {filteredOptions.map((opt, idx) => {
              const isSelected = String(opt.value) === String(value)
              const isHighlighted = idx === highlightedIndex
              const OptIcon = opt.icon

              const canDelete = Boolean(onDeleteOption && opt.deletable)

              return (
                <div
                  key={opt.value ?? idx}
                  className="group relative border-b border-slate-100 dark:border-slate-800/70 last:border-b-0"
                >
                <button
                  ref={(el) => { optionRefs.current[idx] = el }}
                  type="button"
                  onClick={() => handleSelect(opt)}
                  onMouseEnter={() => setHighlightedIndex(idx)}
                  className={`w-full text-left px-3 py-2 rounded-lg text-sm sm:text-sm transition flex items-center justify-between gap-2 cursor-pointer ${canDelete ? 'pr-11' : ''} ${
                    opt.danger
                      ? `bg-rose-50/70 dark:bg-rose-950/40 text-rose-900 dark:text-rose-200 ${isHighlighted ? 'ring-1 ring-rose-300' : ''}`
                      : isSelected
                      ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-900 dark:text-emerald-200 font-semibold border border-emerald-200 dark:border-emerald-800'
                      : isHighlighted
                      ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/60 text-slate-800 dark:text-slate-200'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    {OptIcon && (
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-slate-100 dark:bg-slate-800 text-sky-600 dark:text-sky-400">
                        <OptIcon className="h-3.5 w-3.5" />
                      </span>
                    )}
                    {opt.badge && (
                      <span className="font-mono text-xs font-semibold text-sky-800 dark:text-sky-300 shrink-0">
                        {opt.badge}
                      </span>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-sm sm:text-sm text-slate-900 dark:text-slate-100 leading-snug">
                        {opt.label && String(opt.label).toLowerCase() !== 'null' ? opt.label : (opt.badge || '-')}
                      </div>
                      {opt.subLabel && String(opt.subLabel).toLowerCase() !== 'null' && (
                        <div className="text-xs text-slate-500 dark:text-slate-400 font-normal mt-0.5">{opt.subLabel}</div>
                      )}
                    </div>
                    {opt.danger && <DangerPill text={opt.danger} />}
                  </div>

                  {isSelected && (
                    <Check className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0 ml-2" />
                  )}
                </button>
                {canDelete && (
                  <button
                    type="button"
                    onClick={() => onDeleteOption(opt)}
                    aria-label={`ลบ ${opt.label} ออกจากรายการ`}
                    title="ลบออกจากรายการที่จำไว้"
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-slate-400 opacity-0 transition hover:bg-rose-50 hover:text-rose-600 focus-visible:opacity-100 group-hover:opacity-100 dark:hover:bg-rose-950/60 dark:hover:text-rose-400 [@media(hover:none)]:opacity-100 cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
                </div>
              )
            })}

            {/* ตัวเลือกสร้างใหม่กรณี allowCustom */}
            {allowCustom && query.trim() && !isExactMatch && (
              <button
                ref={(el) => { optionRefs.current[filteredOptions.length] = el }}
                type="button"
                onClick={() => handleSelectCustom(query)}
                onMouseEnter={() => setHighlightedIndex(filteredOptions.length)}
                className={`w-full text-left px-3 py-2 rounded-lg text-sm sm:text-sm transition flex items-center gap-2 cursor-pointer border border-dashed border-sky-300 ${
                  highlightedIndex === filteredOptions.length ? 'bg-sky-100/70 text-sky-950 font-semibold' : 'bg-sky-50/50 text-sky-900 hover:bg-sky-100/50'
                }`}
              >
                <Plus className="h-4 w-4 text-sky-600 shrink-0" />
                <div className="min-w-0">
                  <div className="font-bold text-sky-900">
                    {customLabel(query.trim())}
                  </div>
                  <div className="text-xs text-sky-700">
                    {customPlaceholder}
                  </div>
                </div>
              </button>
            )}
          </div>
        </div>,
        document.body
      )}

      {selectedOption?.danger && !error && (
        <p className="mt-1 text-sm text-rose-600 font-medium">รายการนี้{selectedOption.danger} ตรวจสอบก่อนใช้งาน</p>
      )}
      {error && <p className="mt-1 text-sm text-rose-600 font-medium">{error}</p>}
    </div>
  )
}

// opt.danger = ข้อความสถานะ เช่น "ระงับใช้งาน" / "ยกเลิก" แสดงเป็นป้ายแดงเตือนผู้ใช้
function DangerPill({ text }) {
  return (
    <span className="shrink-0 rounded-full bg-rose-100 px-2 py-0.5 text-xs font-semibold text-rose-700 dark:bg-rose-950/70 dark:text-rose-300">
      {text}
    </span>
  )
}

