import { Calendar, RotateCcw } from 'lucide-react'
import SearchableSelect from '../SearchableSelect'
import Select from '../common/Select'
import {
  THAI_MONTHS,
  createDefaultAccountingDateFilter,
  formatAccountingDateFilterLabel,
  getAvailableAccountingYears,
  lastDaysFilter,
} from '../../lib/accountingDateFilter'

const MODES = [
  { key: 'all', label: 'ทั้งหมด' },
  { key: 'day', label: 'รายวัน' },
  { key: 'month', label: 'รายเดือน' },
  { key: 'year', label: 'รายปี' },
  { key: 'range', label: 'ช่วงวันที่' },
]

const LAST_DAYS = [7, 30]

/**
 * แถบตัวกรอง วัน / เดือน / ปี มาตรฐานสำหรับโมดูลบัญชี
 */
export default function AccountingDateFilter({
  value,
  onChange,
  dateLabel = 'ช่วงเวลา',
  className = '',
  bare = false, // วางในแถบเครื่องมือเดียวกับช่องค้นหา: ไม่มีกรอบของตัวเอง
  compact = false, // เลือกโหมดจาก dropdown เดียวแทนแถวปุ่ม ไม่มีป้ายสรุป
}) {
  const filter = value || createDefaultAccountingDateFilter()
  const years = getAvailableAccountingYears()
  const isFiltered = filter.mode !== 'all'

  const update = (patch) => {
    onChange?.({ ...filter, preset: undefined, ...patch })
  }

  const resetToAll = () => {
    onChange?.(createDefaultAccountingDateFilter())
  }

  return (
    <div
      className={`${bare ? '' : 'rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/50 px-3 py-2 '}flex flex-wrap items-center justify-between gap-2.5 ${compact ? 'w-full sm:w-auto ' : ''}${className}`}
    >
      <div className={`flex flex-wrap items-center gap-2 ${compact ? 'w-full sm:w-auto' : ''}`}>
        {compact ? (
          <Select className="erp-field w-full sm:w-52" aria-label={dateLabel} value={filter.preset || filter.mode} onChange={(e) => {
            const days = LAST_DAYS.find((d) => e.target.value === `last${d}`)
            update(days ? lastDaysFilter(days) : { mode: e.target.value })
          }}>
            <option value="all">{`${dateLabel}: ทั้งหมด`}</option>
            {LAST_DAYS.map((d) => <option key={d} value={`last${d}`}>{d} วันล่าสุด</option>)}
            {MODES.filter((m) => m.key !== 'all').map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
          </Select>
        ) : (<>
        <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-700 dark:text-slate-200 shrink-0">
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
                className={`px-2.5 py-1 rounded-lg text-sm font-medium transition cursor-pointer ${
                  active
                    ? 'bg-[var(--primary)] text-white dark:text-slate-950 font-semibold shadow-2xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {m.label}
              </button>
            )
          })}
        </div>

        </>)}

        {/* Contextual Date Inputs */}
        {filter.mode === 'day' && (
          <input
            type="date"
            value={filter.date || ''}
            onChange={(e) => update({ date: e.target.value })}
            className="px-2.5 py-1 border border-slate-200 dark:border-slate-700 rounded-lg text-sm font-medium bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-amber-500"
          />
        )}

        {filter.mode === 'month' && (
          <div className="flex items-center gap-1.5">
            <div className="min-w-[130px]">
              <SearchableSelect
                value={String(filter.month)}
                onChange={(val) => {
                  if (val) update({ month: Number(val) })
                }}
                size="sm"
                options={THAI_MONTHS.map((name, idx) => ({
                  value: String(idx + 1),
                  label: name,
                  keywords: `${name} ${idx + 1}`,
                }))}
              />
            </div>
            <div className="min-w-[145px]">
              <SearchableSelect
                value={String(filter.year)}
                onChange={(val) => {
                  if (val) update({ year: Number(val) })
                }}
                size="sm"
                options={years.map((y) => ({
                  value: String(y),
                  label: `พ.ศ. ${y + 543} (${y})`,
                  keywords: `${y} ${y + 543}`,
                }))}
              />
            </div>
          </div>
        )}

        {filter.mode === 'year' && (
          <div className="min-w-[160px]">
            <SearchableSelect
              value={String(filter.year)}
              onChange={(val) => {
                if (val) update({ year: Number(val) })
              }}
              size="sm"
              options={years.map((y) => ({
                value: String(y),
                label: `ปี พ.ศ. ${y + 543} (${y})`,
                keywords: `${y} ${y + 543}`,
              }))}
            />
          </div>
        )}

        {filter.mode === 'range' && (
          <div className="flex flex-wrap items-center gap-1.5 text-sm">
            <input
              type="date"
              value={filter.fromDate || ''}
              onChange={(e) => update({ fromDate: e.target.value })}
              className="px-2.5 py-1 border border-slate-200 dark:border-slate-700 rounded-lg text-sm font-medium bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-amber-500"
            />
            <span className="text-slate-400">ถึง</span>
            <input
              type="date"
              value={filter.toDate || ''}
              onChange={(e) => update({ toDate: e.target.value })}
              className="px-2.5 py-1 border border-slate-200 dark:border-slate-700 rounded-lg text-sm font-medium bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-amber-500"
            />
          </div>
        )}
      </div>

      {/* Active Filter Pill + Reset */}
      {!compact && <div className="flex items-center gap-2">
        <span
          className={`text-xs font-medium tabular-nums ${
            isFiltered
              ? 'text-amber-800 dark:text-amber-300'
              : 'text-slate-600 dark:text-slate-300'
          }`}
        >
          {formatAccountingDateFilterLabel(filter)}
        </span>

        {isFiltered && (
          <button
            type="button"
            onClick={resetToAll}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 px-2 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 transition cursor-pointer"
            title="ล้างตัวกรองวัน/เดือน/ปี"
          >
            <RotateCcw className="h-3 w-3" />
            <span>ดูทั้งหมด</span>
          </button>
        )}
      </div>}
    </div>
  )
}
