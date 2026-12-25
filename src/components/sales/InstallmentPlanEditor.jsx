import CurrencyInput from '../CurrencyInput'
import { fieldErrorClass } from '../FieldError'
import { baht } from '../../lib/projects'
import { installmentRemaining, installmentRowsSum, validateInstallmentPlan } from '../../lib/salesDocuments'
import Select from '../common/Select'

const selectCls = 'erp-field'

/**
 * Presentational editor for QT payment plan + VAT point.
 * value = { plan: 'single'|'installments', rows: [{seq,label,amount_type,amount_value}], vatPoint: 'bl'|'inv' }
 */
export default function InstallmentPlanEditor({ value, total, locked = false, lockedSeqs = new Set(), onChange }) {
  // locked = any live BL: plan type + VAT point frozen; rows in lockedSeqs frozen; later rows stay editable
  const maxLockedSeq = Math.max(0, ...lockedSeqs)
  const rowLocked = (r) => lockedSeqs.has(Number(r.seq))
  const { plan, rows = [], vatPoint } = value
  const set = (patch) => onChange({ ...value, ...patch })
  const setRows = (next) => set({ rows: next.map((r, i) => ({ ...r, seq: i + 1 })) })
  const patchRow = (i, patch) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)))

  const rawAmount = (r) => installmentRowsSum([r], total)
  const overPercent = (r) => r.amount_type === 'percent' && Number(r.amount_value) > 100
  const { errors } = validateInstallmentPlan({ plan, rows, total })
  const sum = installmentRowsSum(plan === 'installments' ? rows : [], total)
  const remaining = installmentRemaining(rows, total)

  const addRow = () => {
    const n = rows.length + 1
    setRows([...rows, { seq: n, label: `งวดที่ ${n}`, amount_type: 'percent', amount_value: '' }])
  }

  return (
    <div className="space-y-4 text-sm text-slate-700 dark:text-slate-300">
      {locked && (
        <div className="rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-amber-800 dark:text-amber-300">
          มีใบวางบิลแล้ว — แก้ได้เฉพาะงวดที่ยังไม่วางบิล (งวดที่วางบิลแล้วล็อกไว้)
        </div>
      )}

      <div className="flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-1.5">
          <input
            type="radio"
            checked={plan !== 'installments'}
            disabled={locked}
            onChange={() => set({ plan: 'single' })}
          />
          ก้อนเดียว
        </label>
        <label className="flex items-center gap-1.5">
          <input
            type="radio"
            checked={plan === 'installments'}
            disabled={locked}
            onChange={() => set({ plan: 'installments', rows: rows.length ? rows : [{ seq: 1, label: 'งวดที่ 1', amount_type: 'percent', amount_value: '' }] })}
          />
          แบ่งงวด
        </label>
        <label className="flex items-center gap-1.5 sm:ml-auto">
          <span className="font-semibold">ออกใบกำกับภาษีที่:</span>
          <Select
            className={`${selectCls} !w-auto`}
            value={vatPoint}
            disabled={locked}
            onChange={(e) => set({ vatPoint: e.target.value })}
          >
            <option value="bl">ใบวางบิล</option>
            <option value="inv">ใบเสร็จ</option>
          </Select>
        </label>
      </div>

      {plan === 'installments' && (
        <div className="space-y-2">
          {rows.map((r, i) => (
            <div key={i} className="grid grid-cols-[2rem_1fr_5rem_9rem_9rem_2rem] sm:grid-cols-[2rem_1fr_5rem_9rem_15rem_2rem] items-center gap-2">
              <span className="text-center font-mono text-slate-500">{r.seq}</span>
              <input
                className="erp-field"
                value={r.label}
                disabled={rowLocked(r)}
                onChange={(e) => patchRow(i, { label: e.target.value })}
              />
              <Select
                className={selectCls}
                hideIcon
                aria-label={`หน่วยงวดที่ ${r.seq}`}
                value={r.amount_type}
                disabled={rowLocked(r)}
                onChange={(e) => patchRow(i, { amount_type: e.target.value })}
              >
                <option value="percent">%</option>
                <option value="amount">฿</option>
              </Select>
              <CurrencyInput className={fieldErrorClass(overPercent(r), "!h-10 !py-2 !text-sm")}
                value={r.amount_value}
                disabled={rowLocked(r)}
                showScaleHelper={false}
                onChange={(v) => patchRow(i, { amount_value: v })}
              />
              <div className="text-right font-mono">
                <div className="font-semibold">{baht(rawAmount(r))}</div>
                <div className={`text-xs ${remaining[i].amount < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-500 dark:text-slate-400'}`}>
                  {remaining[i].amount < 0 ? 'เกิน' : 'คงเหลือ'} {baht(Math.abs(remaining[i].amount))} ({baht(Math.abs(remaining[i].percent))}%)
                </div>
              </div>
              <button
                type="button"
                disabled={rowLocked(r) || Number(r.seq) < maxLockedSeq}
                onClick={() => setRows(rows.filter((_, j) => j !== i))}
                className="text-lg text-rose-600 dark:text-rose-400 disabled:opacity-40"
                title="ลบงวด"
              >
                ×
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={addRow}
            className="h-10 rounded-lg border border-slate-300 dark:border-slate-600 px-4 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40"
          >
            + เพิ่มงวด
          </button>
          <div className="flex justify-between border-t border-slate-200 dark:border-slate-700 pt-2 font-semibold">
            <span>รวมทุกงวด / ยอดใบเสนอราคา</span>
            <span className="font-mono">
              {baht(sum)} / {baht(total)}
            </span>
          </div>
          {errors.map((e) => (
            <p key={e} className="text-rose-600 dark:text-rose-400 font-semibold">
              {e}
            </p>
          ))}
        </div>
      )}
    </div>
  )
}
