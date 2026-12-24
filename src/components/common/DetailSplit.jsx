import { Clock, X } from 'lucide-react'

/** Header of a record popup: icon tile, title + document number + badges, one muted line, close button. */
export function DetailHeader({ icon: Icon, title, no, badges = null, sub = null, subIcon: SubIcon = Clock, onClose }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
      <div className="flex min-w-0 items-center gap-3">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-sky-100 dark:bg-sky-950/80 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800">
          <Icon className="h-6 w-6" />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="font-bold text-base text-slate-900 dark:text-slate-100">{title}</h3>
            {no && <span className="font-mono text-sm font-semibold text-sky-800 dark:text-sky-300">{no}</span>}
            {badges}
          </div>
          {sub && (
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-2">
              <SubIcon className="h-3 w-3 shrink-0 text-slate-400 dark:text-slate-500" />
              <span>{sub}</span>
            </p>
          )}
        </div>
      </div>
      <button
        type="button"
        onClick={onClose}
        aria-label="ปิด"
        className="rounded-lg p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
      >
        <X className="h-5 w-5" />
      </button>
    </div>
  )
}

const BOX = 'rounded-xl border border-slate-200 dark:border-slate-800 p-3'

/**
 * Body of a record popup: label/value list on the left, money summary on the right.
 * info: [label, value][] · amounts: { label, value (formatted), total?, rule?, tone? }[] · falsy rows are skipped.
 * With no amounts the list takes the full width.
 */
export function DetailSplit({ info = [], amounts = [], unit = 'บาท' }) {
  const rows = amounts.filter(Boolean)
  return (
    <div className={`grid grid-cols-1 gap-3 text-sm ${rows.length ? 'sm:grid-cols-[1fr_17rem]' : ''}`}>
      <dl className={`grid grid-cols-[7.5rem_1fr] content-start gap-x-3 gap-y-2.5 ${BOX}`}>
        {info.filter(Boolean).map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-slate-500 dark:text-slate-400">{label}</dt>
            <dd className="min-w-0 break-words font-semibold text-slate-900 dark:text-slate-100">{value ?? '-'}</dd>
          </div>
        ))}
      </dl>
      {rows.length > 0 && (
        <dl className={`content-start space-y-1.5 bg-slate-50 dark:bg-slate-800/40 tabular-nums ${BOX}`}>
          {rows.map((a) => (
            <div key={a.label} className={`flex items-baseline justify-between gap-3 ${a.total || a.rule ? 'border-t border-slate-200 dark:border-slate-700 pt-1.5' : ''}`}>
              <dt className={a.total ? 'font-bold text-slate-900 dark:text-slate-100' : 'text-slate-500 dark:text-slate-400'}>{a.label}</dt>
              <dd className={`text-right font-mono ${a.total ? 'font-bold text-lg text-emerald-700 dark:text-emerald-400' : 'font-semibold text-slate-900 dark:text-slate-100'} ${a.tone || ''}`}>{a.value}</dd>
            </div>
          ))}
          {unit && <div className="text-right text-xs text-slate-400 dark:text-slate-500">หน่วย: {unit}</div>}
        </dl>
      )}
    </div>
  )
}
