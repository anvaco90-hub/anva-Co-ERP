// ตัวเลขเป็นป้ายกรอบสี (แบบเดียวกับตัวเลขบนแถบแท็บโมดูล) ให้เห็นชัดว่าเป็นจำนวน
const COUNT_TONE = {
  neutral: 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200',
  warning: 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-400',
  info: 'border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-800 dark:bg-sky-950/60 dark:text-sky-400',
  success: 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-400',
  danger: 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-400',
}
const COUNT_ZERO = 'border-slate-200 bg-white text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-500'
const COUNT_ACTIVE = 'border-transparent bg-white text-slate-900 dark:bg-slate-950 dark:text-white'

/**
 * แถบกรองสถานะบรรทัดเดียวพร้อมจำนวน ใช้แทนการ์ดสรุป + ดรอปดาวน์สถานะ
 * items: [{ key, label, count, tone }] (ไม่ใส่ count = ไม่แสดงตัวเลข) · summary: ข้อความสรุปด้านขวา
 */
export default function StatusTabs({ items, value, onChange, summary = null, ariaLabel = 'กรองตามสถานะ' }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div role="group" aria-label={ariaLabel} className="flex flex-wrap items-center gap-1.5">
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
              {t.count != null && <span
                className={`inline-flex h-5 min-w-[20px] items-center justify-center rounded-md border px-1.5 text-xs font-bold leading-none tabular-nums ${
                  active ? COUNT_ACTIVE : Number(t.count) > 0 ? COUNT_TONE[t.tone] || COUNT_TONE.neutral : COUNT_ZERO
                }`}
              >
                {t.count}
              </span>}
            </button>
          )
        })}
      </div>
      {summary && <div className="text-sm text-slate-600 dark:text-slate-300 tabular-nums">{summary}</div>}
    </div>
  )
}
