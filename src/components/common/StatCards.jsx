// การ์ดขาวเหมือนกันทุกใบ สีอยู่ที่ไอคอนอย่างเดียว
const TONE = {
  slate: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
  sky: 'bg-sky-100 text-sky-700 dark:bg-sky-900/60 dark:text-sky-300',
  emerald: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/60 dark:text-emerald-300',
  amber: 'bg-amber-100 text-amber-700 dark:bg-amber-900/60 dark:text-amber-300',
  rose: 'bg-rose-100 text-rose-700 dark:bg-rose-900/60 dark:text-rose-300',
  purple: 'bg-purple-100 text-purple-700 dark:bg-purple-900/60 dark:text-purple-300',
}

/**
 * การ์ดสรุปแถวเดียวที่กดได้: ไอคอน + ชื่อ + ข้อความรอง (ซ้าย) · ตัวเลข (ขวา)
 * items: [{ key, label, value, unit, hint, icon, tone, active, onClick }] · className: จำนวนคอลัมน์ของ grid
 */
export default function StatCards({ items, className = 'grid-cols-2 lg:grid-cols-4' }) {
  return (
    <div className={`grid gap-2 ${className}`}>
      {items.map(({ key, label, value, unit, hint, icon: Icon, tone, active, onClick }) => {
        const chip = TONE[tone] || TONE.slate
        return (
          <button
            key={key}
            type="button"
            aria-pressed={Boolean(active)}
            onClick={onClick}
            title={hint ? `${label} · ${hint}` : label}
            className={`flex min-w-0 items-center gap-2 rounded-xl border px-2.5 py-1.5 text-left shadow-sm transition cursor-pointer hover:border-[var(--primary)] ${active ? 'border-[var(--primary)] bg-[var(--primary-soft)] ring-1 ring-[var(--primary)]' : 'border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900'} text-slate-900 dark:text-slate-100`}
          >
            <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${chip}`}>
              <Icon className="h-4 w-4" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-xs font-semibold">{label}</span>
              {hint && <span className="block truncate text-xs leading-tight text-slate-500 dark:text-slate-400">{hint}</span>}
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
