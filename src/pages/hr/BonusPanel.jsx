import { useMemo, useState } from 'react'
import { Gift, CheckCircle2, XCircle } from 'lucide-react'
import CurrencyInput from '../../components/CurrencyInput'
import { baht } from '../../lib/projects'
import { round2 } from '../../lib/tax'
import { localToday } from '../../lib/dates'
import { payrollPeriod, payPeriodLabel } from '../../lib/payrollReport'
import PayPeriodPicker from './PayPeriodPicker'
import { findDuplicatePayrollEmployees, capWht } from '../../lib/hrUtils'
import { savePayrollRun, cancelPayrollRun } from '../../lib/payroll'
import { promptDialog } from '../../lib/confirmDialog'
import { toast } from '../../lib/toast'
import { errorMessage } from '../../lib/permissions'

/**
 * โบนัส: ผู้จัดการ (management / admin) สร้างและยกเลิกเอง เป็นรายการ pay_type 'bonus' แยกจากเงินเดือนและ OT
 * ฐานข้อมูลบังคับสิทธิ์ซ้ำอีกชั้น (migration 227)
 */
export default function BonusPanel({ employees = [], payrollHistory = [], historyReady = false, onSaved }) {
  const thisMonth = payrollPeriod({ mode: 'month', year: Number(localToday().slice(0, 4)), month: Number(localToday().slice(5, 7)) })
  const [form, setForm] = useState({ runCode: '', payPeriodStart: thisMonth.from, payPeriodEnd: thisMonth.to, payDate: localToday(), notes: '' })
  const [amounts, setAmounts] = useState({}) // { [empId]: { bonus, wht } }
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const active = employees.filter((e) => e.status !== 'inactive')
  const picked = active.filter((e) => Number(amounts[e.id]?.bonus) > 0)
  const whtOf = (id) => capWht(amounts[id]?.wht, amounts[id]?.bonus)
  const total = round2(picked.reduce((s, e) => s + Number(amounts[e.id].bonus) - whtOf(e.id), 0))
  const dup = useMemo(() => findDuplicatePayrollEmployees({
    selectedEmployees: picked, payrollHistory, payPeriodStart: form.payPeriodStart, payPeriodEnd: form.payPeriodEnd, payTypes: ['bonus'],
  }), [picked, payrollHistory, form.payPeriodStart, form.payPeriodEnd])
  const bonusRows = payrollHistory.filter((p) => p.pay_type === 'bonus')

  const setAmt = (id, k, v) => setAmounts((prev) => ({ ...prev, [id]: { ...prev[id], [k]: v } }))

  async function save(e) {
    e.preventDefault()
    setError('')
    if (!historyReady) return setError('ประวัติเงินเดือนยังโหลดไม่สำเร็จ ยังตรวจการจ่ายซ้ำไม่ได้')
    if (!form.payPeriodStart || !form.payPeriodEnd || !form.payDate) return setError('กรุณาระบุงวดและวันที่จ่ายให้ครบ')
    if (form.payPeriodEnd < form.payPeriodStart) return setError('งวดไม่ถูกต้อง: "ถึงวันที่" อยู่ก่อน "ตั้งแต่วันที่"')
    if (picked.length === 0) return setError('กรอกยอดโบนัสอย่างน้อย 1 คน')
    if (dup.hasDuplicates) return setError(dup.message)
    const runCode = form.runCode.trim() || `BONUS-${form.payPeriodEnd.slice(0, 7).replace('-', '')}`
    setSaving(true)
    try {
      await savePayrollRun(picked.map((emp) => ({
        payType: 'bonus',
        runCode,
        payPeriodStart: form.payPeriodStart,
        payPeriodEnd: form.payPeriodEnd,
        payDate: form.payDate,
        empId: emp.id,
        empName: emp.full_name,
        department: emp.department,
        baseSalary: 0,
        bonus: round2(Number(amounts[emp.id].bonus)),
        whtAmount: whtOf(emp.id),
        notes: form.notes,
      })))
      toast(`บันทึกโบนัส ${runCode} จำนวน ${picked.length} คนแล้ว`)
      setAmounts({})
      setForm((f) => ({ ...f, runCode: '', notes: '' }))
      await onSaved?.()
    } catch (err) {
      setError(errorMessage(err) || 'บันทึกโบนัสไม่สำเร็จ')
    } finally {
      setSaving(false)
    }
  }

  async function cancelRun(p) {
    const reason = await promptDialog(`ยกเลิกโบนัสรอบ ${p.run_code} จ่ายวันที่ ${p.pay_date}?`, {
      title: 'ยกเลิกโบนัส', confirmLabel: 'ยกเลิกรอบนี้', cancelLabel: 'ปิด', danger: true, placeholder: 'เหตุผลที่ยกเลิก',
    })
    if (reason === null) return
    try {
      const done = await cancelPayrollRun({ runCode: p.run_code, payDate: p.pay_date, reason, payType: 'bonus' })
      toast(`ยกเลิกโบนัส ${p.run_code} แล้ว ${done} รายการ`)
      await onSaved?.()
    } catch (err) {
      toast(errorMessage(err) || 'ยกเลิกไม่สำเร็จ', 'error')
    }
  }

  return (
    <div className="space-y-3">
      <form onSubmit={save} className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <h3 className="flex items-center gap-1.5 border-b border-slate-200 p-3 text-sm font-bold text-slate-900 dark:border-slate-800 dark:text-slate-100">
          <Gift className="h-4 w-4 text-emerald-600" /> ขั้นที่ 1: โบนัสของเดือนไหน
        </h3>
        <div className="p-3">
          <PayPeriodPicker
            form={form}
            onChange={(patch) => setForm((f) => ({ ...f, ...patch }))}
            monthLabel="โบนัสของเดือน"
            autoCode={`BONUS-${form.payPeriodEnd.slice(0, 7).replace('-', '')}`}
          />
        </div>
        <div className="border-y border-slate-200 p-3 dark:border-slate-800">
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">ขั้นที่ 2: พิมพ์ยอดโบนัส</h3>
          <p className="text-xs text-slate-500">พิมพ์เฉพาะคนที่ได้โบนัส คนที่เว้นว่างจะไม่ถูกจ่าย</p>
        </div>
        <table className="w-full text-left text-sm">
          <thead className="erp-thead">
            <tr>
              <th className="px-3 py-2">พนักงาน</th>
              <th className="px-3 py-2 text-right">โบนัส</th>
              <th className="px-3 py-2 text-right">หักภาษี</th>
              <th className="hidden px-3 py-2 text-right sm:table-cell">โอนให้พนักงาน</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
            {active.map((emp) => {
              const net = round2(Math.max(0, Number(amounts[emp.id]?.bonus || 0)) - whtOf(emp.id))
              return (
                <tr key={emp.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/60">
                  <td className="px-3 py-2">
                    <div className="font-semibold text-slate-900 dark:text-slate-100">{emp.full_name}</div>
                    {emp.department && <div className="text-xs text-slate-500">{emp.department}</div>}
                  </td>
                  <td className="px-3 py-2"><div className="ml-auto max-w-36"><CurrencyInput value={amounts[emp.id]?.bonus ?? ''} onChange={(v) => setAmt(emp.id, 'bonus', v)} showScaleHelper={false} ariaLabel={`โบนัส ${emp.full_name}`} /></div></td>
                  <td className="px-3 py-2"><div className="ml-auto max-w-36"><CurrencyInput value={amounts[emp.id]?.wht ?? ''} onChange={(v) => setAmt(emp.id, 'wht', v)} showScaleHelper={false} ariaLabel={`หักภาษี ${emp.full_name}`} /></div></td>
                  <td className={`hidden px-3 py-2 text-right text-base font-bold tabular-nums sm:table-cell ${net > 0 ? 'text-emerald-700' : 'text-slate-400'}`}>{baht(net)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        <div className="flex items-center justify-between gap-3 border-t border-slate-300 bg-slate-50 px-3 py-2.5 text-sm font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-800/40 dark:text-slate-100">
          <span>รวมโอนให้พนักงาน {picked.length} คน</span>
          <span className="text-base tabular-nums text-emerald-700">{baht(total)}</span>
        </div>
        {(error || dup.hasDuplicates) && (
          <div className="mx-3 mt-3 rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700">{error || dup.message}</div>
        )}
        <div className="flex justify-end border-t border-slate-100 bg-slate-50/60 p-3 dark:border-slate-800 dark:bg-slate-800/40">
          <button type="submit" disabled={saving || picked.length === 0 || dup.hasDuplicates}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] px-5 py-2 font-semibold text-white hover:bg-[var(--primary-hover)] cursor-pointer disabled:cursor-not-allowed disabled:opacity-50">
            <CheckCircle2 className="h-4 w-4" /><span>{saving ? 'กำลังบันทึก...' : `ยืนยันจ่ายโบนัส (${picked.length} คน)`}</span>
          </button>
        </div>
      </form>

      <div className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-slate-100 p-3 text-sm font-bold text-slate-900 dark:border-slate-800 dark:text-slate-100">ประวัติโบนัส</div>
        <div className="overflow-x-auto">
          <table className="w-full table-auto text-left text-sm">
            <thead className="erp-thead whitespace-nowrap">
              <tr>
                <th className="px-3 py-2">รหัสรอบ</th>
                <th className="px-3 py-2">วันที่จ่าย</th>
                <th className="px-3 py-2">พนักงาน</th>
                <th className="px-3 py-2 text-right">โบนัส</th>
                <th className="px-3 py-2 text-right">โอนสุทธิ</th>
                <th className="px-3 py-2 text-right">จัดการ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {bonusRows.length === 0 ? (
                <tr><td colSpan={6} className="px-3 py-4 text-center text-slate-500">ยังไม่มีโบนัส</td></tr>
              ) : bonusRows.map((p) => (
                <tr key={p.id} className={p.status === 'cancelled' ? 'text-slate-400' : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'}>
                  <td className="px-3 py-1.5 font-mono font-bold text-[#1E88E5]">
                    {p.run_code}
                    <div className="font-sans text-xs font-normal text-slate-500">งวด {payPeriodLabel(p.pay_period_start, p.pay_period_end)}</div>
                  </td>
                  <td className="px-3 py-1.5 font-mono">{p.pay_date}</td>
                  <td className="px-3 py-1.5">{p.emp_name}</td>
                  <td className="px-3 py-1.5 text-right font-mono tabular-nums">{baht(p.bonus)}</td>
                  <td className="px-3 py-1.5 text-right font-mono tabular-nums">{baht(p.net_pay)}</td>
                  <td className="px-3 py-1.5 text-right">
                    {p.status === 'cancelled' ? <span className="text-xs">ยกเลิกแล้ว</span> : (
                      <button type="button" onClick={() => cancelRun(p)}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-50 cursor-pointer">
                        <XCircle className="h-3 w-3" /><span>ยกเลิกรอบ</span>
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
