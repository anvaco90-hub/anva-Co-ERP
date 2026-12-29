import { useEffect, useMemo, useState } from 'react'
import { useCompanyProfile } from '../../components/useCompanyProfile'
import { companyAddressLine, companyTaxLine } from '../../lib/companyProfile'
import { fetchPayrollHistory } from '../../lib/payroll'
import { buildPayrollReport, payrollPeople, payrollPeriod } from '../../lib/payrollReport'
import { THAI_MONTHS } from '../../lib/accountingDateFilter'
import { formatThaiDate, thaiBahtText } from '../../lib/accounting'
import { baht } from '../../lib/projects'
import { localToday } from '../../lib/dates'
import { printElement } from '../../lib/printElement'
import Modal from '../../components/common/Modal'
import PrintModalHeader, { PRINT_FIELD, PRINT_OPTIONS_BAR, PrintModeSwitch, PrintOptionRow, PrintToggleChip } from '../../components/reports/PrintModalHeader'
import Select from '../../components/common/Select'

const MONEY_COLS = [
  ['base', 'เงินเดือน'], ['ot', 'ค่าล่วงเวลา'], ['bonus', 'เบี้ยขยัน/โบนัส'], ['commission', 'คอมมิชชั่น'], ['gross', 'รวมรายได้'],
  ['ssf', 'ประกันสังคม'], ['wht', 'ภาษีหัก ณ ที่จ่าย'], ['deptReport', 'หักกรมรายงาน'], ['salaryDeduction', 'หักเงินเดือน'], ['deduct', 'รวมรายการหัก'], ['net', 'จ่ายสุทธิ'],
]
const STRONG = new Set(['gross', 'deduct', 'net'])
const cell = 'border border-neutral-300 px-1.5 py-1'
const money = (v) => (v ? baht(v) : '-')

/** Payroll register for a chosen period, on A4 landscape. */
export default function PayrollReportModal({ employees = [], preparedBy = '', onClose }) {
  const company = useCompanyProfile()
  const today = localToday()
  const thisYear = Number(today.slice(0, 4))
  const [mode, setMode] = useState('month')
  const [month, setMonth] = useState(Number(today.slice(5, 7)))
  const [year, setYear] = useState(thisYear)
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`)
  const [to, setTo] = useState(today)
  const [by, setBy] = useState('entry')
  const [department, setDepartment] = useState('')
  const [person, setPerson] = useState('')
  const [signatures, setSignatures] = useState(true)
  const [entries, setEntries] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const period = useMemo(() => payrollPeriod({ mode, month, year, from, to }), [mode, month, year, from, to])
  const badRange = !period.from || !period.to || period.from > period.to

  useEffect(() => {
    if (badRange) {
      setEntries([])
      setError('วันที่เริ่มต้องไม่เกินวันที่สิ้นสุด')
      setLoading(false)
      return undefined
    }
    let alive = true
    setLoading(true)
    setError('')
    fetchPayrollHistory({ from: period.from, to: period.to, status: 'paid' })
      .then((rows) => alive && setEntries(rows))
      .catch((err) => {
        if (!alive) return
        setEntries([])
        setError(`โหลดข้อมูลเงินเดือนไม่สำเร็จ: ${err.message}`)
      })
      .finally(() => alive && setLoading(false))
    return () => { alive = false }
  }, [period, badRange])

  const departments = useMemo(() => [...new Set(entries.map((e) => e.department).filter(Boolean))].sort(), [entries])
  // a department with no pay in the new period would otherwise keep filtering unseen
  const activeDept = departments.includes(department) ? department : ''
  const peopleOptions = useMemo(() => payrollPeople(entries.filter((e) => !activeDept || e.department === activeDept)), [entries, activeDept])
  const activePerson = peopleOptions.find((p) => p.key === person) // same reason as activeDept
  const { rows, totals, people } = useMemo(
    () => buildPayrollReport(entries, { by, department: activeDept, person: activePerson?.key, employees }),
    [entries, by, activeDept, activePerson?.key, employees]
  )
  const perEntry = by === 'entry'
  const infoCols = perEntry ? 6 : 5
  const periodText = `${formatThaiDate(period.from)} ถึง ${formatThaiDate(period.to)}`
  const canPrint = !loading && !error && rows.length > 0

  return (
    <Modal onClose={onClose} size="xl" label="รายงานการจ่ายเงินเดือน" className="flex max-h-[96vh] flex-col overflow-hidden">
      <PrintModalHeader
        title="รายงานการจ่ายเงินเดือน"
        subtitle={loading ? 'กำลังโหลด...' : `${people} คน · จ่ายสุทธิ ${baht(totals.net)} บาท`}
        onPrint={() => canPrint && printElement('printable-report', `รายงานการจ่ายเงินเดือน ${activePerson ? `${activePerson.name} ` : ''}${period.from} ถึง ${period.to}`, { orientation: 'landscape' })}
        onClose={onClose}
      />
      <div className={`${PRINT_OPTIONS_BAR} space-y-2`}>
        <PrintOptionRow label="ช่วงเวลา">
          <PrintModeSwitch value={mode} onChange={setMode} options={[{ value: 'month', label: 'รายเดือน' }, { value: 'year', label: 'รายปี' }, { value: 'range', label: 'กำหนดเอง' }]} />
          {mode === 'month' && (
            <Select aria-label="เดือน" className={PRINT_FIELD} value={month} onChange={(e) => setMonth(Number(e.target.value))}>
              {THAI_MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
            </Select>
          )}
          {mode !== 'range' && (
            <Select aria-label="ปี" className={PRINT_FIELD} value={year} onChange={(e) => setYear(Number(e.target.value))}>
              {Array.from({ length: 8 }, (_, i) => thisYear - i).map((y) => <option key={y} value={y}>พ.ศ. {y + 543}</option>)}
            </Select>
          )}
          {mode === 'range' && (
            <>
              <input type="date" aria-label="ตั้งแต่วันที่" className={PRINT_FIELD} value={from} onChange={(e) => setFrom(e.target.value)} />
              <span className="text-xs text-slate-500">ถึง</span>
              <input type="date" aria-label="ถึงวันที่" className={PRINT_FIELD} value={to} onChange={(e) => setTo(e.target.value)} />
            </>
          )}
        </PrintOptionRow>
        <PrintOptionRow label="แบบรายงาน">
          <PrintModeSwitch value={by} onChange={setBy} options={[{ value: 'entry', label: 'ทุกรายการจ่าย' }, { value: 'employee', label: 'สรุปรายคน' }]} />
          <Select aria-label="แผนก" className={PRINT_FIELD} value={activeDept} onChange={(e) => setDepartment(e.target.value)}>
            <option value="">ทุกแผนก</option>
            {departments.map((d) => <option key={d} value={d}>{d}</option>)}
          </Select>
          <Select aria-label="พนักงาน" className={PRINT_FIELD} value={activePerson?.key || ''} onChange={(e) => setPerson(e.target.value)}>
            <option value="">พนักงานทุกคน</option>
            {peopleOptions.map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}
          </Select>
          <PrintToggleChip checked={signatures} onChange={setSignatures}>ช่องลงนาม</PrintToggleChip>
        </PrintOptionRow>
      </div>

      <div className="flex-1 overflow-auto bg-slate-100 p-4">
        <div id="printable-report" className="paper-sheet mx-auto w-full min-w-[900px] max-w-6xl bg-white p-6 text-xs leading-snug text-black shadow">
          <div className="text-center">
            <h1 className="text-base font-bold">{company.name}</h1>
            <p>{companyAddressLine(company)}</p>
            <p>{companyTaxLine(company)}</p>
            <h2 className="mt-2 text-lg font-bold">รายงานการจ่ายเงินเดือนพนักงาน{perEntry ? '' : ' (สรุปรายคน)'}</h2>
            <p>วันที่จ่าย {badRange ? '-' : periodText}{activeDept ? ` · แผนก${activeDept}` : ''}{activePerson ? ` · ${activePerson.name}` : ''}</p>
          </div>
          <div className="mb-1 mt-2 flex justify-between">
            <span>จำนวนพนักงาน {people} คน · {entries.length ? rows.length : 0} รายการ</span>
            <span>หน่วย: บาท · พิมพ์วันที่ {formatThaiDate(today)}</span>
          </div>
          <table className="w-full border-collapse">
            <thead className="bg-neutral-100">
              <tr>
                <th className={cell}>ลำดับ</th>
                {perEntry && <th className={cell}>วันที่จ่าย</th>}
                {perEntry && <th className={cell}>รอบจ่าย</th>}
                <th className={cell}>รหัส</th>
                <th className={cell}>ชื่อ - นามสกุล</th>
                <th className={cell}>แผนก</th>
                {!perEntry && <th className={cell}>จำนวนครั้ง</th>}
                {MONEY_COLS.map(([k, label]) => <th key={k} className={cell}>{label}</th>)}
              </tr>
            </thead>
            <tbody>
              {(loading || error || rows.length === 0) && (
                <tr>
                  <td colSpan={infoCols + MONEY_COLS.length} className={`${cell} py-6 text-center`}>
                    {loading ? 'กำลังโหลดข้อมูล...' : error || 'ไม่มีการจ่ายเงินเดือนในช่วงเวลาที่เลือก'}
                  </td>
                </tr>
              )}
              {!loading && rows.map((r, i) => (
                <tr key={r.key} className="break-inside-avoid">
                  <td className={`${cell} text-center`}>{i + 1}</td>
                  {perEntry && <td className={`${cell} whitespace-nowrap`}>{formatThaiDate(r.payDate)}</td>}
                  {perEntry && <td className={`${cell} whitespace-nowrap`}>{r.runCode}</td>}
                  <td className={`${cell} whitespace-nowrap`}>{r.empCode}</td>
                  <td className={`${cell} whitespace-nowrap`}>{r.name}</td>
                  <td className={cell}>{r.department}</td>
                  {!perEntry && <td className={`${cell} text-center`}>{r.count}</td>}
                  {MONEY_COLS.map(([k]) => (
                    <td key={k} className={`${cell} whitespace-nowrap text-right tabular-nums ${STRONG.has(k) ? 'font-semibold' : ''}`}>{money(r[k])}</td>
                  ))}
                </tr>
              ))}
              {!loading && rows.length > 0 && (
                <tr className="break-inside-avoid bg-neutral-100 font-bold">
                  <td colSpan={infoCols} className={`${cell} text-right tabular-nums`}>รวมทั้งสิ้น</td>
                  {MONEY_COLS.map(([k]) => <td key={k} className={`${cell} whitespace-nowrap text-right tabular-nums`}>{money(totals[k])}</td>)}
                </tr>
              )}
            </tbody>
          </table>
          {!loading && rows.length > 0 && (
            <div className="mt-2 flex justify-between break-inside-avoid">
              <span>จ่ายสุทธิ (ตัวอักษร): <b>{thaiBahtText(totals.net)}</b></span>
              <span>ประกันสังคมส่วนนายจ้างสมทบ: <b>{baht(totals.ssfEmployer)}</b> บาท</span>
            </div>
          )}
          {signatures && (
            <div className="mt-10 grid grid-cols-3 gap-8 break-inside-avoid text-center">
              {[['ผู้จัดทำ', preparedBy], ['ผู้ตรวจสอบ', ''], ['ผู้อนุมัติ', '']].map(([role, name]) => (
                <div key={role}>
                  <div>ลงชื่อ ..............................................</div>
                  <div className="mt-1">({name || '..............................................'})</div>
                  <div className="mt-1">{role}</div>
                  <div className="mt-1">วันที่ ......../......../........</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Modal>
  )
}
