import { Calendar, RotateCcw } from 'lucide-react'
import {
  THAI_MONTHS,
  createDefaultAccountingDateFilter,
  formatAccountingDateFilterLabel,
  getAvailableAccountingYears,
} from '../../lib/accountingDateFilter'

const MODES = [
  { key: 'all', label: 'ทั้งหมด' },
  { key: 'day', label: 'รายวัน' },
  { key: 'month', label: 'รายเดือน' },
  { key: 'year', label: 'รายปี' },
  { key: 'range', label: 'ช่วงวันที่' },
]

/**
 * แถบตัวกรอง วัน / เดือน / ปี มาตรฐานสำหรับโมดูลบัญชี
 */
export default function AccountingDateFilter({
  value,
  onChange,
  dateLabel = 'ช่วงเวลา',
  className = '',
}) {
  const filter = value || createDefaultAccountingDateFilter()
  const years = getAvailableAccountingYears()
  const isFiltered = filter.mode !== 'all'

  const update = (patch) => {
    onChange?.({ ...filter, ...patch })
  }

  const resetToAll = () => {
    onChange?.(createDefaultAccountingDateFilter())
  }

  return (
    <div
      className={`rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/50 px-3 py-2 flex flex-wrap items-center justify-between gap-2.5 ${className}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 shrink-0">
          <Calendar className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
          <span>{dateLabel}:</span>
        </span>

        {/* Segmented Mode Buttons */}
        <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5">
          {MODES.map((m) => {
            const active = filter.mode === m.key
            return (
              <button
                key={m.key}
                type="button"
                onClick={() => update({ mode: m.key })}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition cursor-pointer ${
                  active
                    ? 'bg-amber-500 text-slate-950 font-semibold shadow-2xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {m.label}
              </button>
            )
          })}
        </div>

        {/* Contextual Date Inputs */}
        {filter.mode === 'day' && (
          <input
            type="date"
            value={filter.date || ''}
            onChange={(e) => update({ date: e.target.value })}
            className="px-2.5 py-1 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-medium bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-amber-500"
          />
        )}

        {filter.mode === 'month' && (
          <div className="flex items-center gap-1.5">
            <select
              value={filter.month}
              onChange={(e) => update({ month: Number(e.target.value) })}
              className="px-2.5 py-1 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-medium bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-amber-500"
            >
              {THAI_MONTHS.map((name, idx) => (
                <option key={idx + 1} value={idx + 1}>
                  {name}
                </option>
              ))}
            </select>
            <select
              value={filter.year}
              onChange={(e) => update({ year: Number(e.target.value) })}
              className="px-2.5 py-1 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-medium bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-amber-500 tabular-nums"
            >
              {years.map((y) => (
                <option key={y} value={y}>
                  พ.ศ. {y + 543} ({y})
                </option>
              ))}
            </select>
          </div>
        )}

        {filter.mode === 'year' && (
          <select
            value={filter.year}
            onChange={(e) => update({ year: Number(e.target.value) })}
            className="px-2.5 py-1 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-medium bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-amber-500 tabular-nums"
          >
            {years.map((y) => (
              <option key={y} value={y}>
                ปี พ.ศ. {y + 543} ({y})
              </option>
            ))}
          </select>
        )}

        {filter.mode === 'range' && (
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <input
              type="date"
              value={filter.fromDate || ''}
              onChange={(e) => update({ fromDate: e.target.value })}
              className="px-2.5 py-1 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-medium bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-amber-500"
            />
            <span className="text-slate-400">ถึง</span>
            <input
              type="date"
              value={filter.toDate || ''}
              onChange={(e) => update({ toDate: e.target.value })}
              className="px-2.5 py-1 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-medium bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-amber-500"
            />
          </div>
        )}
      </div>

      {/* Active Filter Pill + Reset */}
      <div className="flex items-center gap-2">
        <span
          className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium tabular-nums ${
            isFiltered
              ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800'
              : 'bg-slate-200/70 dark:bg-slate-700/60 text-slate-600 dark:text-slate-300'
          }`}
        >
          {formatAccountingDateFilterLabel(filter)}
        </span>

        {isFiltered && (
          <button
            type="button"
            onClick={resetToAll}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 px-2 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 transition cursor-pointer"
            title="ล้างตัวกรองวัน/เดือน/ปี"
          >
            <RotateCcw className="h-3 w-3" />
            <span>ดูทั้งหมด</span>
          </button>
        )}
      </div>
    </div>
  )
}
