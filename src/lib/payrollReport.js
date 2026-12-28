import { round2 } from './tax.js'
import { THAI_MONTHS } from './accountingDateFilter.js'

const SUM_KEYS = ['base', 'ot', 'bonus', 'commission', 'gross', 'ssf', 'wht', 'deptReport', 'deduct', 'net', 'ssfEmployer']
const n = (v) => Number(v) || 0
const pad = (v) => String(v).padStart(2, '0')

/** First and last pay date of a report period. mode: 'month' | 'year' | 'range'. */
export function payrollPeriod({ mode, month, year, from, to }) {
  if (mode === 'range') return { from, to }
  if (mode === 'year') return { from: `${year}-01-01`, to: `${year}-12-31` }
  return { from: `${year}-${pad(month)}-01`, to: `${year}-${pad(month)}-${pad(new Date(year, month, 0).getDate())}` }
}

/** ชื่องวดภาษาไทย: ทั้งเดือน = "ธันวาคม 2569", บางส่วน = "1 - 15 ธันวาคม 2569". '' ถ้าวันที่ไม่ครบ */
export function payPeriodLabel(start, end) {
  if (!start || !end) return ''
  const [y1, m1, d1] = start.split('-').map(Number)
  const [y2, m2, d2] = end.split('-').map(Number)
  const my = (m, y) => `${THAI_MONTHS[m - 1]} ${y + 543}`
  if (y1 !== y2 || m1 !== m2) return `${d1} ${my(m1, y1)} - ${d2} ${my(m2, y2)}`
  if (d1 === d2) return `${d1} ${my(m1, y1)}`
  if (d1 === 1 && end === payrollPeriod({ mode: 'month', month: m1, year: y1 }).to) return my(m1, y1)
  return `${d1} - ${d2} ${my(m1, y1)}`
}

const toLine = (e, empCode) => ({
  key: e.id,
  payDate: e.pay_date,
  runCode: e.run_code,
  payType: e.pay_type || 'salary',
  empCode: empCode.get(e.emp_id) || '-',
  name: e.emp_name || '-',
  department: e.department || '-',
  count: 1,
  base: n(e.base_salary),
  ot: n(e.ot_amount),
  bonus: round2(n(e.diligence_bonus) + n(e.bonus)),
  commission: n(e.commission),
  gross: n(e.gross_pay),
  ssf: n(e.ssf_employee),
  wht: n(e.wht_amount),
  deptReport: n(e.dept_report_deduction),
  deduct: round2(n(e.gross_pay) - n(e.net_pay)),
  net: n(e.net_pay),
  ssfEmployer: n(e.ssf_employer),
})

const addTo = (sum, line) => SUM_KEYS.forEach((k) => { sum[k] = round2(sum[k] + line[k]) })

/**
 * Payroll register lines and their totals. by: 'entry' = one line per payment, 'employee' = one line per person.
 * People are matched by emp_id; payroll of a deleted employee has none and is matched by name.
 */
export function buildPayrollReport(entries = [], { by = 'entry', department = '', employees = [] } = {}) {
  const empCode = new Map(employees.map((e) => [e.id, e.emp_code]))
  const lines = entries
    .filter((e) => !department || e.department === department)
    .map((e) => ({ ...toLine(e, empCode), person: e.emp_id || `name:${e.emp_name}` }))
  const totals = Object.fromEntries(SUM_KEYS.map((k) => [k, 0]))
  lines.forEach((l) => addTo(totals, l))

  let rows = lines
  if (by === 'employee') {
    const people = new Map()
    for (const l of lines) {
      const p = people.get(l.person)
      if (!p) people.set(l.person, { ...l, key: l.person })
      else {
        addTo(p, l)
        p.count += 1
      }
    }
    rows = [...people.values()]
  }
  rows = [...rows].sort((a, b) =>
    (by === 'entry' ? String(a.payDate).localeCompare(String(b.payDate)) : 0)
    || a.empCode.localeCompare(b.empCode) || a.name.localeCompare(b.name, 'th'))
  return { rows, totals, people: new Set(lines.map((l) => l.person)).size }
}
