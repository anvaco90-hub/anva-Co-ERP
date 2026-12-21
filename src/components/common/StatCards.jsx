const TONE = {
  slate: { card: 'border-slate-200 bg-white text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100', chip: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300' },
  sky: { card: 'border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-300', chip: 'bg-sky-100 text-sky-700 dark:bg-sky-900/60 dark:text-sky-300' },
  emerald: { card: 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300', chip: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/60 dark:text-emerald-300' },
  amber: { card: 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300', chip: 'bg-amber-100 text-amber-700 dark:bg-amber-900/60 dark:text-amber-300' },
  rose: { card: 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300', chip: 'bg-rose-100 text-rose-700 dark:bg-rose-900/60 dark:text-rose-300' },
  purple: { card: 'border-purple-200 bg-purple-50 text-purple-800 dark:border-purple-800 dark:bg-purple-950/40 dark:text-purple-300', chip: 'bg-purple-100 text-purple-700 dark:bg-purple-900/60 dark:text-purple-300' },
}

/**
 * การ์ดสรุปแถวเดียวที่กดได้: ไอคอน + ชื่อ + ข้อความรอง (ซ้าย) · ตัวเลข (ขวา)
 * items: [{ key, label, value, unit, hint, icon, tone, active, onClick }] · className: จำนวนคอลัมน์ของ grid
 */
export default function StatCards({ items, className = 'grid-cols-2 lg:grid-cols-4' }) {
  return (
    <div className={`grid gap-2 ${className}`}>
      {items.map(({ key, label, value, unit, hint, icon: Icon, tone, active, onClick }) => {
        const t = TONE[tone] || TONE.slate
        return (
          <button
            key={key}
            type="button"
            aria-pressed={Boolean(active)}
            onClick={onClick}
            title={hint ? `${label} · ${hint}` : label}
            className={`flex min-w-0 items-center gap-2 rounded-xl border px-2.5 py-1.5 text-left shadow-sm transition cursor-pointer hover:brightness-[0.98] ${t.card} ${active ? 'ring-2 ring-[var(--primary)]' : ''}`}
          >
            <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${t.chip}`}>
              <Icon className="h-4 w-4" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-xs font-semibold">{label}</span>
              {hint && <span className="block truncate text-[11px] leading-tight opacity-75">{hint}</span>}
            </span>
            <span className="shrink-0 whitespace-nowrap text-base font-bold tabular-nums">
              {value}{unit && <span className="ml-1 text-xs font-normal opacity-75">{unit}</span>}
            </span>
          </button>
        )
      })}
    </div>
  )
}
