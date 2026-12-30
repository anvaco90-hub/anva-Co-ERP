import { useState } from 'react'
import Select from '../../components/common/Select'
import { THAI_MONTHS } from '../../lib/accountingDateFilter'
import { payrollPeriod, payPeriodLabel } from '../../lib/payrollReport'

const FIELD = 'w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-900'
const LABEL = 'mb-1 block text-sm font-semibold text-slate-700'

/**
 * เลือกงวดจ่ายด้วยชื่อเดือน; ต้นงวด/สิ้นงวดคิดให้เป็นทั้งเดือน กำหนดวันเองได้ใน "ตัวเลือกเพิ่มเติม"
 * form: { payPeriodStart, payPeriodEnd, payDate, runCode }, onChange(patch), children = ช่องอื่นในแถวเดียวกัน
 */
export default function PayPeriodPicker({ form, onChange, monthLabel, autoCode, children }) {
  const [custom, setCustom] = useState(false)
  // ปีและเดือนอ่านจากต้นงวด ช่องวันที่ถูกลบว่างได้ จึงจำค่าล่าสุดไว้
  const [ym, setYm] = useState(() => form.payPeriodStart.slice(0, 7).split('-').map(Number))
  const [year, month] = ym
  const thisYear = new Date().getFullYear()
  const years = [...new Set([thisYear - 1, thisYear, thisYear + 1, year])].sort()

  const pick = (y, m) => {
    setYm([y, m])
    setCustom(false)
    const { from, to } = payrollPeriod({ mode: 'month', year: y, month: m })
    onChange({ payPeriodStart: from, payPeriodEnd: to })
  }

  return (
    <div className="space-y-3 text-sm">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <span className={LABEL}>{monthLabel}</span>
          <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-2">
            <Select aria-label="เดือน" className={FIELD} value={month} onChange={(e) => pick(year, Number(e.target.value))}>
              {THAI_MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
            </Select>
            <Select aria-label="ปี" className={FIELD} value={year} onChange={(e) => pick(Number(e.target.value), month)}>
              {years.map((y) => <option key={y} value={y}>{y + 543}</option>)}
            </Select>
          </div>
        </div>
        <label className="block">
          <span className={LABEL}>วันที่โอนเงิน</span>
          <input type="date" required value={form.payDate} onChange={(e) => onChange({ payDate: e.target.value })} className={FIELD} />
          {form.payDate && <span className="mt-1 block text-xs text-slate-500">{payPeriodLabel(form.payDate, form.payDate)}</span>}
        </label>
        {children}
      </div>

      <details className="rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-800/40">
        <summary className="cursor-pointer text-slate-600">
          งวด <b className="text-slate-900 dark:text-slate-100">{payPeriodLabel(form.payPeriodStart, form.payPeriodEnd) || 'ยังไม่ครบ'}</b>
          <span className="ml-2 text-xs text-slate-500">กดเพื่อกำหนดวันเอง หรือตั้งรหัสรอบ</span>
        </summary>
        <div className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label className="flex cursor-pointer items-center gap-1.5 text-slate-700">
              <input type="checkbox" checked={custom} onChange={(e) => (e.target.checked ? setCustom(true) : pick(year, month))} />
              กำหนดวันเอง เช่น จ่ายครึ่งเดือน
            </label>
            {custom && (
              <div className="mt-2 grid grid-cols-2 gap-2">
                <label><span className="mb-1 block text-xs text-slate-600">ตั้งแต่วันที่</span>
                  <input type="date" value={form.payPeriodStart} onChange={(e) => onChange({ payPeriodStart: e.target.value })} className={FIELD} /></label>
                <label><span className="mb-1 block text-xs text-slate-600">ถึงวันที่</span>
                  <input type="date" value={form.payPeriodEnd} onChange={(e) => onChange({ payPeriodEnd: e.target.value })} className={FIELD} /></label>
              </div>
            )}
          </div>
          <label><span className="mb-1 block text-xs text-slate-600">รหัสรอบ (เว้นว่างได้ ระบบตั้งให้)</span>
            <input type="text" placeholder={autoCode} value={form.runCode} onChange={(e) => onChange({ runCode: e.target.value })} className={`${FIELD} font-mono`} /></label>
        </div>
      </details>
    </div>
  )
}
