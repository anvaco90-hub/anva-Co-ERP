import { useState } from 'react'
import { ChevronUp, Plus } from 'lucide-react'

/**
 * One-line note for a table row or a small form: "+ หมายเหตุ" opens the input, "ซ่อน" folds it again.
 * A folded note with text shows a preview, so nothing typed looks lost. For long text use CollapsibleDetailField.
 */
export default function InlineNote({ value = '', onChange, label = 'หมายเหตุ', placeholder = '', ariaLabel, inputClassName = 'erp-field', className = '' }) {
  const [open, setOpen] = useState(false)
  const text = String(value || '').trim()
  const link = 'inline-flex min-w-0 max-w-full items-center gap-1 text-sm font-medium text-slate-500 hover:text-[var(--primary)] cursor-pointer dark:text-slate-400'
  return (
    <div className={`flex min-w-0 items-center gap-2 ${className}`}>
      {open ? (
        <>
          <input type="text" autoFocus aria-label={ariaLabel || label} placeholder={placeholder || label} value={value || ''} onChange={(e) => onChange(e.target.value)} className={`${inputClassName} min-w-0 flex-1`} />
          <button type="button" onClick={() => setOpen(false)} className={`${link} shrink-0`} aria-label={`ซ่อน${ariaLabel || label}`}>
            <ChevronUp className="h-3.5 w-3.5" /> ซ่อน
          </button>
        </>
      ) : (
        <button type="button" onClick={() => setOpen(true)} aria-expanded={false} title={text ? `${text} (กดเพื่อแก้ไข)` : `เพิ่ม${label}`} className={link}>
          {text ? (
            <>
              <span className="shrink-0">{label}:</span>
              <span className="truncate font-normal text-slate-700 dark:text-slate-200">{text}</span>
              <span className="shrink-0 font-semibold text-sky-600 dark:text-sky-400">แก้ไข</span>
            </>
          ) : (
            <><Plus className="h-3.5 w-3.5 shrink-0" /> {label}</>
          )}
        </button>
      )}
    </div>
  )
}
