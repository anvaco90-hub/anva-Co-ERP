import { baht } from '../../lib/projects'
import { RADIO, RADIO_LABEL, clampDiscount } from '../../lib/formChoices'

const MODES = [
  ['none', 'ไม่มี'],
  ['whole_bill', 'ทั้งใบ'],
  ['per_item', 'แยกรายการ'],
]

/**
 * One-line discount picker shared by QuotationForm and SalesDocFormPage.
 * New discounts are percent only; discountType 'amount' exists for old quotations (children = convert button).
 */
export default function CommercialDiscountCard({
  discountMode = 'none',
  discountType = 'percent',
  discountValue = '0',
  discountAmount = 0,
  unitLabel = 'บาท',
  className = '',
  onModeChange,
  onValueChange,
  children,
}) {
  const isPercent = discountType === 'percent'
  return (
    <div
      role="radiogroup"
      aria-label="ส่วนลด"
      className={`flex min-h-9 flex-wrap items-center gap-x-4 gap-y-1.5 text-sm text-slate-700 dark:text-slate-200 ${className}`}
    >
      <span className="w-24 shrink-0 font-semibold">ส่วนลด (%)</span>
      {MODES.map(([mode, label]) => (
        <label key={mode} className={RADIO_LABEL}>
          <input
            type="radio"
            name="discount-mode"
            className={RADIO}
            checked={discountMode === mode}
            onChange={() => onModeChange(mode)}
          />
          {label}
        </label>
      ))}
      {discountMode === 'whole_bill' && (
        <span className="inline-flex items-center gap-1.5">
          <input
            type="number"
            min="0"
            max={isPercent ? '100' : undefined}
            step="0.5"
            aria-label={isPercent ? 'ส่วนลดทั้งใบ (%)' : `ส่วนลดทั้งใบ (${unitLabel})`}
            className="input !rounded-lg !px-2 !py-1.5 text-right tabular-nums !w-24"
            value={discountValue}
            onChange={(e) => onValueChange(clampDiscount(e.target.value, isPercent ? 100 : Infinity))}
          />
          {isPercent ? '%' : unitLabel}
          {children}
        </span>
      )}
      {discountMode === 'per_item' && (
        <span className="text-xs text-slate-500 dark:text-slate-400">กรอกที่ช่อง “ลด %” ในตาราง</span>
      )}
      {discountAmount > 0 && (
        <span className="ml-auto font-semibold tabular-nums text-rose-600 dark:text-rose-400">
          ส่วนลด {baht(discountAmount)} {unitLabel}
        </span>
      )}
    </div>
  )
}
