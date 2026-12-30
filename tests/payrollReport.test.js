import test from 'node:test'
import assert from 'node:assert/strict'
import { buildPayrollReport, employeePayHistory, payrollPeriod, payPeriodLabel } from '../src/lib/payrollReport.js'
import { nextHrAssetCode } from '../src/lib/hrUtils.js'
import { rowClick } from '../src/lib/rowClick.js'

const pay = (o) => ({ department: 'HR', base_salary: 20000, ot_amount: 500, diligence_bonus: 0, commission: 0, gross_pay: 20500, ssf_employee: 750, ssf_employer: 750, wht_amount: 100.25, net_pay: 19649.75, ...o })
const entries = [
  pay({ id: 1, emp_id: 'a', emp_name: 'ก', pay_date: '2026-02-28' }),
  pay({ id: 2, emp_id: 'a', emp_name: 'ก', pay_date: '2026-01-31' }),
  pay({ id: 3, emp_id: 'b', emp_name: 'ข', pay_date: '2026-01-31', department: 'ENG' }),
]
const employees = [{ id: 'a', emp_code: 'E2' }, { id: 'b', emp_code: 'E1' }]

test('payroll period covers the whole month, including leap February', () => {
  assert.deepEqual(payrollPeriod({ mode: 'month', month: 2, year: 2028 }), { from: '2028-02-01', to: '2028-02-29' })
  assert.deepEqual(payrollPeriod({ mode: 'year', year: 2026 }), { from: '2026-01-01', to: '2026-12-31' })
})

test('payroll report lists payments by pay date, then employee code, and totals them', () => {
  const r = buildPayrollReport(entries, { employees })
  assert.deepEqual(r.rows.map((x) => x.key), [3, 2, 1])
  assert.equal(r.people, 2)
  assert.equal(r.totals.net, 58949.25)
  assert.equal(r.totals.deduct, 2550.75)
  assert.equal(r.totals.gross - r.totals.deduct, r.totals.net)
})

test('payroll report per employee keeps the same totals and does not merge deleted employees by missing id', () => {
  const gone = [pay({ id: 4, emp_id: null, emp_name: 'ค', pay_date: '2026-01-31' }), pay({ id: 5, emp_id: null, emp_name: 'ง', pay_date: '2026-01-31' })]
  const r = buildPayrollReport([...entries, ...gone], { by: 'employee', employees })
  assert.equal(r.rows.length, 4)
  const a = r.rows.find((x) => x.empCode === 'E2')
  assert.equal(a.count, 2)
  assert.equal(a.net, 39299.5)
  assert.equal(r.totals.net, buildPayrollReport([...entries, ...gone], { employees }).totals.net)
  assert.equal(buildPayrollReport(entries, { department: 'ENG', employees }).rows.length, 1)
})

test('asset code runs per category from the highest number in use', () => {
  const codes = ['AST-IT-01', 'AST-IT-09', 'AST-VEH-03', 'AST-202612-555', null]
  assert.equal(nextHrAssetCode('คอมพิวเตอร์และไอที', codes), 'AST-IT-10')
  assert.equal(nextHrAssetCode('ยานพาหนะ', codes), 'AST-VEH-04')
  assert.equal(nextHrAssetCode('โทรศัพท์', codes), 'AST-PHN-01')
  assert.equal(nextHrAssetCode('หมวดอื่น', codes), '')
})

test('a row click opens the detail, but not from a button inside or a menu outside the row', () => {
  let opened = 0
  const props = rowClick(() => { opened += 1 })
  const row = { contains: (t) => t.inRow }
  const click = (t) => props.onClick({ currentTarget: row, target: t })
  click({ inRow: true, closest: () => null })
  assert.equal(opened, 1)
  click({ inRow: true, closest: () => ({}) })
  click({ inRow: false, closest: () => null })
  assert.equal(opened, 1)
  assert.deepEqual(rowClick(null), {})
})

test('salary, OT and bonus rows of one person add up to one line per employee', () => {
  const rows = [
    { id: 's', emp_id: 'e1', emp_name: 'ก', pay_type: 'salary', base_salary: 30000, gross_pay: 30000, net_pay: 29117.5, ssf_employee: 875, dept_report_deduction: 7.5 },
    { id: 'o', emp_id: 'e1', emp_name: 'ก', pay_type: 'ot', ot_amount: 200, gross_pay: 200, net_pay: 200 },
    { id: 'b', emp_id: 'e1', emp_name: 'ก', pay_type: 'bonus', bonus: 1000, gross_pay: 1000, net_pay: 1000 },
  ]
  const { rows: lines } = buildPayrollReport(rows, { by: 'employee' })
  assert.equal(lines.length, 1)
  assert.equal(lines[0].base, 30000)
  assert.equal(lines[0].ot, 200)
  assert.equal(lines[0].bonus, 1000)
  assert.equal(lines[0].deptReport, 7.5)
  assert.equal(lines[0].count, 3)
})

test('an old row without pay_type keeps its OT and diligence bonus', () => {
  const { rows: [line] } = buildPayrollReport([{ id: 'x', emp_id: 'e1', emp_name: 'ก', ot_amount: 500, diligence_bonus: 300, gross_pay: 800, net_pay: 800 }])
  assert.equal(line.payType, 'salary')
  assert.equal(line.ot, 500)
  assert.equal(line.bonus, 300)
})

test('a pay period is named by its Thai month, or by its days when it is not a whole month', () => {
  assert.equal(payPeriodLabel('2026-12-01', '2026-12-31'), 'ธันวาคม 2569')
  assert.equal(payPeriodLabel('2028-02-01', '2028-02-29'), 'กุมภาพันธ์ 2571')
  assert.equal(payPeriodLabel('2027-02-01', '2027-02-28'), 'กุมภาพันธ์ 2570')
  assert.equal(payPeriodLabel('2026-12-01', '2026-12-15'), '1 - 15 ธันวาคม 2569')
  assert.equal(payPeriodLabel('2026-12-25', '2026-12-25'), '25 ธันวาคม 2569')
  assert.equal(payPeriodLabel('2026-12-16', '2027-01-15'), '16 ธันวาคม 2569 - 15 มกราคม 2570')
  assert.equal(payPeriodLabel('', '2026-12-31'), '')
})

test('employee pay history splits salary, OT and bonus, finds OT inside old mixed rows and leaves cancelled out of totals', () => {
  const h = employeePayHistory([
    { id: 1, emp_id: 'a', pay_type: 'salary', net_pay: 1000, ot_amount: 0, bonus: 0 },
    { id: 2, emp_id: 'a', pay_type: 'ot', net_pay: 200, ot_amount: 200, bonus: 0 },
    { id: 3, emp_id: 'a', pay_type: 'bonus', net_pay: 450, ot_amount: 0, bonus: 500 },
    { id: 4, emp_id: 'a', pay_type: null, net_pay: 1100, ot_amount: 100 },
    { id: 5, emp_id: 'a', pay_type: 'salary', net_pay: 9999, status: 'cancelled' },
    { id: 6, emp_id: 'b', pay_type: 'salary', net_pay: 7777, ot_amount: 50 },
  ], 'a')
  const ids = (rows) => rows.map((r) => r.id)
  assert.deepEqual([ids(h.salary), ids(h.ot), ids(h.bonus)], [[1, 4, 5], [2, 4], [3]])
  assert.deepEqual(h.totals, { salary: 2100, ot: 300, bonus: 500 })
  assert.deepEqual(employeePayHistory([{ emp_id: undefined, net_pay: 1 }], undefined).salary, [])
})
