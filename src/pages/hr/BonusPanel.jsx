import { Fragment, useMemo, useState } from 'react'
import { Gift, CheckCircle2, ChevronDown, ChevronRight, Search, XCircle } from 'lucide-react'
import CurrencyInput from '../../components/CurrencyInput'
import FilterSelect from '../../components/common/FilterSelect'
import StatusBadge from '../../components/common/StatusBadge'
import StatusTabs from '../../components/common/StatusTabs'
import { baht } from '../../lib/projects'
import { round2 } from '../../lib/tax'
import { localToday } from '../../lib/dates'
import { payrollPeriod, payPeriodLabel } from '../../lib/payrollReport'
import PayPeriodPicker from './PayPeriodPicker'
import { findDuplicatePayrollEmployees, capWht, filterEmployees, groupBonusRuns, filterBonusRuns } from '../../lib/hrUtils'
import { savePayrollRun, cancelPayrollRun } from '../../lib/payroll'
import { promptDialog } from '../../lib/confirmDialog'
import { toast } from '../../lib/toast'
import { errorMessage } from '../../lib/permissions'

const thaiDay = (d) => payPeriodLabel(d, d) || '-'

function SearchBox({ value, onChange, placeholder }) {
  return (
    <div className="relative w-full sm:w-72">
      <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        // ช่องนี้อยู่ในฟอร์มจ่ายโบนัส: กด Enter ต้องไม่กลายเป็นการยืนยันจ่าย
        onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }}
        placeholder={placeholder}
        aria-label={placeholder}
        className="h-9 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-sm focus:border-emerald-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800"
      />
    </div>
  )
}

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
  const [empQuery, setEmpQuery] = useState('')
  const [dept, setDept] = useState('ALL')
  const [filledOnly, setFilledOnly] = useState(false)
  const [runFilter, setRunFilter] = useState({ query: '', year: 'all', status: 'all' })
  const [openRun, setOpenRun] = useState('')

  const active = employees.filter((e) => e.status !== 'inactive')
  const picked = active.filter((e) => Number(amounts[e.id]?.bonus) > 0)
  const whtOf = (id) => capWht(amounts[id]?.wht, amounts[id]?.bonus)
  const total = round2(picked.reduce((s, e) => s + Number(amounts[e.id].bonus) - whtOf(e.id), 0))
  const dup = useMemo(() => findDuplicatePayrollEmployees({
    selectedEmployees: picked, payrollHistory, payPeriodStart: form.payPeriodStart, payPeriodEnd: form.payPeriodEnd, payTypes: ['bonus'],
  }), [picked, payrollHistory, form.payPeriodStart, form.payPeriodEnd])

  const departments = [...new Set(active.map((e) => e.department).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'th'))
  // "ใส่ยอดแล้ว" ดูว่าเคยพิมพ์ ไม่ดูยอด: ลบตัวเลขเพื่อพิมพ์ใหม่ แถวต้องไม่หายไปกลางคัน
  const shown = filterEmployees(active, empQuery, dept).filter((e) => !filledOnly || amounts[e.id])
  const hiddenPicked = picked.filter((e) => !shown.includes(e)).length
  const showAll = () => { setEmpQuery(''); setDept('ALL'); setFilledOnly(false) }

  const allRuns = useMemo(() => groupBonusRuns(payrollHistory), [payrollHistory])
  const years = [...new Set(allRuns.map((r) => String(r.payDate).slice(0, 4)))].sort().reverse()
  const inScope = filterBonusRuns(allRuns, { ...runFilter, status: 'all' })
  const runs = filterBonusRuns(inScope, { status: runFilter.status })
  const cancelledCount = inScope.filter((r) => r.cancelled).length
  const paidTotal = round2(inScope.filter((r) => !r.cancelled).reduce((sum, r) => sum + r.net, 0))
  const patchRunFilter = (patch) => setRunFilter((f) => ({ ...f, ...patch }))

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

  async function cancelRun(run) {
    const reason = await promptDialog(`ยกเลิกโบนัสทั้งรอบ ${run.runCode} จ่ายวันที่ ${thaiDay(run.payDate)} จำนวน ${run.people.length} คน รวม ${baht(run.net)} บาท?`, {
      title: 'ยกเลิกโบนัส', confirmLabel: 'ยกเลิกรอบนี้', cancelLabel: 'ปิด', danger: true, placeholder: 'เหตุผลที่ยกเลิก',
    })
    if (reason === null) return
    try {
      const done = await cancelPayrollRun({ runCode: run.runCode, payDate: run.payDate, reason, payType: 'bonus' })
      toast(`ยกเลิกโบนัส ${run.runCode} แล้ว ${done} รายการ`)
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
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <SearchBox value={empQuery} onChange={setEmpQuery} placeholder="ค้นหาชื่อ รหัส หรือตำแหน่ง" />
            <FilterSelect
              className="w-full sm:w-52"
              buttonClassName="erp-field !h-9 !py-1"
              ariaLabel="กรองตามแผนก"
              value={dept}
              onChange={setDept}
              options={[{ value: 'ALL', label: 'ทุกแผนก' }, ...departments.map((d) => ({ value: d, label: d }))]}
            />
            <StatusTabs
              ariaLabel="กรองตามการใส่ยอด"
              value={filledOnly ? 'filled' : 'all'}
              onChange={(k) => setFilledOnly(k === 'filled')}
              items={[
                { key: 'all', label: 'ทุกคน', count: active.length },
                { key: 'filled', label: 'ใส่ยอดแล้ว', count: picked.length, tone: 'success' },
              ]}
            />
          </div>
        </div>
        <table className="w-full text-left text-sm">
          <thead className="erp-thead">
            <tr>
              <th className="px-3 py-2">พนักงาน</th>
              <th className="px-3 py-2 text-right">โบนัส (บาท)</th>
              <th className="px-3 py-2 text-right">หักภาษี (บาท)</th>
              <th className="hidden px-3 py-2 text-right sm:table-cell">โอนให้พนักงาน</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
            {shown.length === 0 && (
              <tr><td colSpan={4} className="px-3 py-6 text-center text-slate-500">
                {active.length === 0 ? 'ยังไม่มีพนักงานที่ทำงานอยู่' : <>{filledOnly && picked.length === 0 ? 'ยังไม่ได้ใส่ยอดโบนัสให้ใคร' : 'ไม่พบพนักงานตามที่ค้นหา'} <button type="button" onClick={showAll} className="font-semibold text-emerald-700 hover:underline cursor-pointer">แสดงทุกคน</button></>}
              </td></tr>
            )}
            {shown.map((emp) => {
              const net = round2(Math.max(0, Number(amounts[emp.id]?.bonus || 0)) - whtOf(emp.id))
              return (
                <tr key={emp.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/60">
                  <td className="px-3 py-2">
                    <div className="font-semibold text-slate-900 dark:text-slate-100">{emp.full_name}</div>
                    <div className="text-xs text-slate-500">{[emp.department, emp.position].filter(Boolean).join(' · ')}</div>
                  </td>
                  <td className="px-3 py-2"><div className="ml-auto max-w-36"><CurrencyInput value={amounts[emp.id]?.bonus ?? ''} onChange={(v) => setAmt(emp.id, 'bonus', v)} showScaleHelper={false} ariaLabel={`โบนัส ${emp.full_name}`} /></div></td>
                  <td className="px-3 py-2"><div className="ml-auto max-w-36"><CurrencyInput value={amounts[emp.id]?.wht ?? ''} onChange={(v) => setAmt(emp.id, 'wht', v)} showScaleHelper={false} ariaLabel={`หักภาษี ${emp.full_name}`} /></div></td>
                  <td className={`hidden px-3 py-2 text-right text-base font-bold tabular-nums sm:table-cell ${net > 0 ? 'text-emerald-700' : 'text-slate-400'}`}>{net > 0 ? baht(net) : '-'}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        <div className="flex items-center justify-between gap-3 border-t border-slate-300 bg-slate-50 px-3 py-2.5 text-sm font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-800/40 dark:text-slate-100">
          <span>
            รวมโอนให้พนักงาน {picked.length} คน
            {hiddenPicked > 0 && <button type="button" onClick={showAll} className="ml-2 text-xs font-semibold text-amber-700 hover:underline cursor-pointer dark:text-amber-400">รวม {hiddenPicked} คนที่ตัวกรองซ่อนอยู่ กดเพื่อแสดง</button>}
          </span>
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
        <div className="space-y-2 border-b border-slate-200 p-3 dark:border-slate-800">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">ประวัติโบนัส</h3>
            <p className="text-xs text-slate-500">1 แถวคือ 1 รอบจ่าย กดที่แถวเพื่อดูรายชื่อพนักงาน</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <SearchBox value={runFilter.query} onChange={(query) => patchRunFilter({ query })} placeholder="ค้นหาชื่อพนักงาน หรือรหัสรอบ" />
            <FilterSelect
              className="w-full sm:w-40"
              buttonClassName="erp-field !h-9 !py-1"
              ariaLabel="กรองตามปีที่จ่าย"
              value={runFilter.year}
              onChange={(year) => patchRunFilter({ year })}
              options={[{ value: 'all', label: 'ทุกปี' }, ...years.map((y) => ({ value: y, label: `ปี ${Number(y) + 543}` }))]}
            />
          </div>
          <StatusTabs
            value={runFilter.status}
            onChange={(status) => patchRunFilter({ status })}
            items={[
              { key: 'all', label: 'ทั้งหมด', count: inScope.length },
              { key: 'paid', label: 'จ่ายแล้ว', count: inScope.length - cancelledCount, tone: 'success' },
              { key: 'cancelled', label: 'ยกเลิกแล้ว', count: cancelledCount, tone: 'danger' },
            ]}
            summary={<>จ่ายแล้วรวม <b className="text-emerald-700 dark:text-emerald-400">{baht(paidTotal)}</b> บาท</>}
          />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full table-auto text-left text-sm">
            <thead className="erp-thead whitespace-nowrap">
              <tr>
                <th className="px-3 py-2">รอบโบนัส</th>
                <th className="px-3 py-2">วันที่จ่าย</th>
                <th className="px-3 py-2 text-right">จำนวนคน</th>
                <th className="px-3 py-2 text-right">โบนัส (บาท)</th>
                <th className="px-3 py-2 text-right">หักภาษี (บาท)</th>
                <th className="px-3 py-2 text-right">โอนให้พนักงาน (บาท)</th>
                <th className="px-3 py-2">สถานะ</th>
                <th className="px-3 py-2 text-right">จัดการ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {runs.length === 0 && (
                <tr><td colSpan={8} className="px-3 py-6 text-center text-slate-500">
                  {!historyReady ? 'ยังโหลดประวัติโบนัสไม่เสร็จ' : allRuns.length === 0 ? 'ยังไม่เคยจ่ายโบนัส' : (
                    <>ไม่พบรอบโบนัสตามที่กรอง <button type="button" onClick={() => setRunFilter({ query: '', year: 'all', status: 'all' })} className="font-semibold text-emerald-700 hover:underline cursor-pointer">ล้างตัวกรอง</button></>
                  )}
                </td></tr>
              )}
              {runs.map((run) => {
                const open = openRun === run.key
                const Chevron = open ? ChevronDown : ChevronRight
                const toggle = () => setOpenRun(open ? '' : run.key)
                return (
                  <Fragment key={run.key}>
                    <tr onClick={toggle} className={`cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/60 ${run.cancelled ? 'text-slate-400' : 'text-slate-700 dark:text-slate-200'}`}>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <button type="button" aria-expanded={open} onClick={(e) => { e.stopPropagation(); toggle() }} className="flex items-start gap-1.5 text-left cursor-pointer">
                          <Chevron className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                          <span>
                            <span className="block font-semibold">{payPeriodLabel(run.periodStart, run.periodEnd)}</span>
                            <span className="block font-mono text-xs text-slate-500">{run.runCode}</span>
                          </span>
                        </button>
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">{thaiDay(run.payDate)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{run.people.length}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{baht(run.bonus)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{baht(run.wht)}</td>
                      <td className={`px-3 py-2 text-right font-bold tabular-nums ${run.cancelled ? '' : 'text-emerald-700 dark:text-emerald-400'}`}>{baht(run.net)}</td>
                      <td className="px-3 py-2 whitespace-nowrap"><StatusBadge group={run.cancelled ? 'danger' : 'success'} label={run.cancelled ? 'ยกเลิกแล้ว' : 'จ่ายแล้ว'} /></td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        {!run.cancelled && (
                          <button type="button" onClick={(e) => { e.stopPropagation(); cancelRun(run) }}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-50 cursor-pointer">
                            <XCircle className="h-3 w-3" /><span>ยกเลิกทั้งรอบ</span>
                          </button>
                        )}
                      </td>
                    </tr>
                    {open && run.people.map((p) => (
                      <tr key={p.id} className="bg-slate-50/70 text-slate-600 dark:bg-slate-800/40 dark:text-slate-300">
                        <td colSpan={3} className="py-1.5 pl-9 pr-3">
                          {p.emp_name}{p.department && <span className="ml-2 text-xs text-slate-500">{p.department}</span>}
                          {run.cancelled && p.cancel_reason && <span className="ml-2 text-xs text-slate-500">เหตุผลที่ยกเลิก: {p.cancel_reason}</span>}
                        </td>
                        <td className="px-3 py-1.5 text-right tabular-nums">{baht(p.bonus)}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums">{baht(p.wht_amount)}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums">{baht(p.net_pay)}</td>
                        <td colSpan={2} />
                      </tr>
                    ))}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
