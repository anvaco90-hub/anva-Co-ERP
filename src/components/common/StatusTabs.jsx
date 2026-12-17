const COUNT_TONE = {
  neutral: 'text-slate-700 dark:text-slate-200',
  warning: 'text-amber-700 dark:text-amber-400',
  info: 'text-sky-700 dark:text-sky-400',
  success: 'text-emerald-700 dark:text-emerald-400',
  danger: 'text-rose-700 dark:text-rose-400',
}

/**
 * แถบกรองสถานะบรรทัดเดียวพร้อมจำนวน ใช้แทนการ์ดสรุป + ดรอปดาวน์สถานะ
 * items: [{ key, label, count, tone }] · summary: ข้อความสรุปด้านขวา
 */
export default function StatusTabs({ items, value, onChange, summary = null }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div role="group" aria-label="กรองตามสถานะ" className="flex flex-wrap items-center gap-1.5">
        {items.map((t) => {
          const active = value === t.key
          return (
            <button
              key={t.key || 'all'}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(t.key)}
              className={`inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-sm font-semibold transition cursor-pointer ${
                active
                  ? 'border-[var(--primary)] bg-[var(--primary)] text-white dark:text-slate-950'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              <span>{t.label}</span>
              <span className={`tabular-nums font-bold ${active ? '' : COUNT_TONE[t.tone] || COUNT_TONE.neutral}`}>{t.count}</span>
            </button>
          )
        })}
      </div>
      {summary && <div className="text-sm text-slate-600 dark:text-slate-300 tabular-nums">{summary}</div>}
    </div>
  )
}
