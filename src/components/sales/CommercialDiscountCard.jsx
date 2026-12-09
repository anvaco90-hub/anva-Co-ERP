import { useId } from 'react'
import { Info, Tag } from 'lucide-react'
import { baht } from '../../lib/projects'
import { formatDiscountPercent, summarizeCommercialDiscount } from '../../lib/tax'

/**
 * Shared Commercial Discount card used in both QuotationForm and SalesDocFormPage.
 * Makes whole-bill Baht vs. Percent discount entry unmistakable with live dual readouts.
 */
export default function CommercialDiscountCard({
  title = 'ส่วนลดทางการค้า (Commercial Discount)',
  subtitle = 'เลือกวิธีคำนวณส่วนลดทั้งบิล หรือกำหนดส่วนลดรายแถวในตารางสินค้า',
  discountMode = 'none',
  discountType = 'amount',
  discountValue = '0',
  subtotal = 0,
  discountAmount,
  currency = 'THB',
  perItemHint = 'กรอกช่อง “ส่วนลด %” ได้ในแต่ละแถวของตารางสินค้าด้านบน',
  compact = false,
  onModeChange,
  onTypeChange,
  onValueChange,
}) {
  const inputId = useId()
  const unitLabel = currency === 'THB' ? 'บาท' : currency
  const unitSymbol = currency === 'THB' ? '฿' : currency

  const summary = summarizeCommercialDiscount({
    discountMode,
    discountType,
    discountValue,
    subtotal,
    discountAmount,
  })
  const pctText = formatDiscountPercent(summary.discountPercent)

  return (
    <div
      className={`rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 ${
        compact ? 'p-4 space-y-3' : 'p-5 space-y-4 shadow-sm'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Tag className="h-4 w-4 text-sky-600 dark:text-sky-400" />
            <span>{title}</span>
          </h2>
          {!compact && (
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{subtitle}</p>
          )}
        </div>

        {summary.discountAmount > 0 ? (
          <span className="inline-flex items-center gap-1.5 rounded-md bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 px-3 py-0.5 text-xs font-sans tabular-nums font-bold text-rose-700 dark:text-rose-300">
            <span>ลด -{baht(summary.discountAmount)} {unitLabel}</span>
            <span className="text-[11px] font-semibold text-rose-600/80 dark:text-rose-300/80">
              ({pctText}%)
            </span>
          </span>
        ) : discountMode === 'whole_bill' && summary.hasPendingItems ? (
          <span className="inline-flex items-center rounded-md bg-sky-50 dark:bg-sky-950/50 border border-sky-200 dark:border-sky-800 px-3 py-0.5 text-[11px] font-sans tabular-nums font-semibold text-sky-700 dark:text-sky-300">
            {discountType === 'percent'
              ? `ตั้งลด ${pctText}% (รอกรอกรายการสินค้า)`
              : `ตั้งลด ${baht(summary.enteredValue)} ${unitLabel} (รอกรอกรายการสินค้า)`}
          </span>
        ) : (
          <span className="inline-flex items-center rounded-md bg-slate-100 dark:bg-slate-800 px-2.5 py-0.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
            ไม่มีส่วนลด
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <button
          type="button"
          onClick={() => onModeChange?.('none')}
          className={`px-3.5 py-2.5 rounded-lg border text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
            discountMode === 'none'
              ? 'border-[var(--primary)] dark:border-slate-200 bg-[var(--primary)] dark:bg-slate-100 text-white dark:text-slate-900 shadow-2xs'
              : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-slate-400 hover:bg-slate-50'
          }`}
        >
          ไม่ให้ส่วนลด
        </button>
        <button
          type="button"
          onClick={() => onModeChange?.('whole_bill')}
          className={`px-3.5 py-2.5 rounded-lg border text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
            discountMode === 'whole_bill'
              ? 'border-[var(--primary)] bg-[var(--primary)] text-white shadow-2xs'
              : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-sky-400 hover:text-sky-700'
          }`}
        >
          ส่วนลดทั้งใบ
        </button>
        <button
          type="button"
          onClick={() => onModeChange?.('per_item')}
          className={`px-3.5 py-2.5 rounded-lg border text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
            discountMode === 'per_item'
              ? 'border-[var(--primary)] bg-[var(--primary)] text-white shadow-2xs'
              : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-sky-400 hover:text-sky-700'
          }`}
        >
          ลดต่อรายการ (%)
        </button>
      </div>

      {discountMode === 'whole_bill' && (
        <div className="rounded-xl border border-sky-200/80 dark:border-sky-800/60 bg-slate-50/85 dark:bg-slate-800/45 p-3.5 space-y-2.5">
          <div className={`flex flex-wrap items-end gap-3 ${compact ? '' : 'lg:flex-nowrap'}`}>
            {/* 1. เลือกวิธีระบุส่วนลด (บาท หรือ %) */}
            <div className="shrink-0">
              <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                วิธีระบุส่วนลดทั้งใบ
              </div>
              <div className="inline-flex rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-1 gap-1">
                <button
                  type="button"
                  onClick={() => onTypeChange?.('amount')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition whitespace-nowrap inline-flex items-center gap-1 ${
                    discountType === 'amount'
                      ? 'bg-[var(--primary)] text-white shadow-2xs'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <span>{unitSymbol}</span>
                  <span>ลดเป็น{unitLabel}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onTypeChange?.('percent')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition whitespace-nowrap inline-flex items-center gap-1 ${
                    discountType === 'percent'
                      ? 'bg-[var(--primary)] text-white shadow-2xs'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <span>%</span>
                  <span>ลดเป็นเปอร์เซ็นต์</span>
                </button>
              </div>
            </div>

            {/* 2. ช่องกรอกจำนวนส่วนลด (ขยายเต็มพื้นที่ที่เหลือ) */}
            <div className="flex-1 min-w-[200px]">
              <label
                htmlFor={inputId}
                className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1.5"
              >
                {discountType === 'amount'
                  ? `กรอกจำนวนเงินที่ลด (${unitLabel})`
                  : 'กรอกอัตราส่วนลด (% จากยอดรวม)'}
              </label>
              <div className="flex items-center rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden focus-within:border-sky-600 focus-within:ring-2 focus-within:ring-sky-600/15 transition">
                <span className="px-3 py-2 bg-sky-50 dark:bg-sky-950/60 border-r border-slate-200 dark:border-slate-700 text-xs font-bold text-sky-700 dark:text-sky-300 shrink-0 select-none">
                  {discountType === 'amount' ? unitSymbol : '%'}
                </span>
                <input
                  id={inputId}
                  type="number"
                  min="0"
                  max={discountType === 'percent' ? '100' : undefined}
                  step={discountType === 'amount' ? '1' : '0.5'}
                  className="w-full min-w-0 bg-transparent px-3 py-2 text-right text-sm font-sans tabular-nums font-bold text-slate-900 dark:text-slate-100 focus:outline-none"
                  placeholder={discountType === 'amount' ? 'เช่น 500' : 'เช่น 5'}
                  value={discountValue}
                  onChange={(e) => {
                    const raw = e.target.value
                    onValueChange?.(raw === '' || Number(raw) >= 0 ? raw : '0')
                  }}
                />
                <span className="pr-3 text-xs font-semibold text-slate-500 dark:text-slate-400 shrink-0 select-none">
                  {discountType === 'amount' ? unitLabel : '%'}
                </span>
              </div>
            </div>

            {/* 3. สรุปทันทีให้เห็นชัดทั้ง กี่บาท และ กี่ % */}
            <div className={`shrink-0 ${compact ? 'w-full sm:w-auto sm:min-w-[250px]' : 'w-full md:w-auto md:min-w-[270px]'}`}>
              <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                ผลคำนวณส่วนลดที่หักจริง
              </div>
              <div className="grid grid-cols-2 divide-x divide-slate-200 dark:divide-slate-700 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden">
                <div className="px-3 py-1.5">
                  <div className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                    คิดเป็นเงิน ({unitLabel})
                  </div>
                  <div
                    className={`text-xs font-sans tabular-nums font-bold mt-0.5 whitespace-nowrap ${
                      summary.discountAmount > 0
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {summary.discountAmount > 0 ? `-${baht(summary.discountAmount)}` : '0.00'} {unitLabel}
                  </div>
                </div>
                <div className="px-3 py-1.5">
                  <div className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                    คิดเป็นอัตรา (%)
                  </div>
                  <div
                    className={`text-xs font-sans tabular-nums font-bold mt-0.5 whitespace-nowrap ${
                      summary.discountPercent > 0
                        ? 'text-sky-700 dark:text-sky-300'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {pctText}%
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] pt-1 border-t border-slate-200/70 dark:border-slate-700/60">
            <span className="text-slate-500 dark:text-slate-400">
              ยอดตั้งต้นก่อนหักส่วนลด:{' '}
              <strong className="font-sans tabular-nums text-slate-700 dark:text-slate-200">
                {baht(subtotal)} {unitLabel}
              </strong>
            </span>

            {summary.isOverHundredPercent ? (
              <span className="text-amber-700 dark:text-amber-400 font-medium">
                กรอกเกิน 100% — ระบบคำนวณส่วนลดให้สูงสุดไม่เกิน 100%
              </span>
            ) : summary.isCappedAtSubtotal ? (
              <span className="text-amber-700 dark:text-amber-400 font-medium">
                ยอดส่วนลดเกินราคาสินค้า — หักได้สูงสุด {baht(subtotal)} {unitLabel}
              </span>
            ) : summary.hasPendingItems ? (
              <span className="text-sky-700 dark:text-sky-300">
                เพิ่มรายการสินค้าด้านบน เพื่อคำนวณส่วนลดจากยอดรวมจริง
              </span>
            ) : discountType === 'amount' && summary.discountAmount > 0 ? (
              <span className="text-slate-600 dark:text-slate-300">
                ลดคงที่ {baht(summary.discountAmount)} {unitLabel} (เท่ากับลด {pctText}% ของยอดก่อนลด)
              </span>
            ) : discountType === 'percent' && summary.discountPercent > 0 ? (
              <span className="text-slate-600 dark:text-slate-300">
                ลด {pctText}% จาก {baht(subtotal)} {unitLabel} = ลดจริง {baht(summary.discountAmount)} {unitLabel}
              </span>
            ) : (
              <span className="text-slate-500 dark:text-slate-400">
                เลือก {unitSymbol} เพื่อลดเป็นจำนวนเงิน หรือเลือก % เพื่อลดตามสัดส่วนยอดรวม
              </span>
            )}
          </div>
        </div>
      )}

      {discountMode === 'per_item' && (
        <div className="rounded-lg bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 px-3 py-2 text-[11px] text-sky-800 dark:text-sky-300 flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-1.5">
            <Info className="h-3.5 w-3.5 shrink-0" />
            <span>{perItemHint}</span>
          </span>
          {summary.discountAmount > 0 && (
            <span className="font-sans tabular-nums font-bold text-sky-900 dark:text-sky-200">
              รวมลดแล้ว {baht(summary.discountAmount)} {unitLabel} ({pctText}%)
            </span>
          )}
        </div>
      )}
    </div>
  )
}
