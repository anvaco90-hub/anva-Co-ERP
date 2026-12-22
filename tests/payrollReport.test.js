import test from 'node:test'
import assert from 'node:assert/strict'
import { buildPayrollReport, payrollPeriod } from '../src/lib/payrollReport.js'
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
