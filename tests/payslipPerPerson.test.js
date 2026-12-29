import test from 'node:test'
import assert from 'node:assert/strict'
import { buildPayrollReport, runPayslips } from '../src/lib/payrollReport.js'
import { payslipHtml } from '../src/lib/documentPrints.js'

const pay = (id, emp, type, over = {}) => ({
  id, emp_id: emp, emp_name: `คน ${emp}`, department: 'บัญชี', run_code: 'PAY-202612', pay_date: '2026-12-25', pay_type: type, status: 'paid',
  pay_period_start: '2026-12-01', pay_period_end: '2026-12-31',
  base_salary: type === 'salary' ? 20000 : 0, ot_amount: type === 'ot' ? 1500.5 : 0, ot_hours: type === 'ot' ? 8 : 0,
  ssf_employee: type === 'salary' ? 875 : 0, gross_pay: type === 'salary' ? 20000 : 1500.5, net_pay: type === 'salary' ? 19125 : 1500.5, ...over,
})
const run = { runCode: 'PAY-202612', payDate: '2026-12-25', empIds: ['a', 'b'] }

test('salary and OT of one run become one slip per person', () => {
  const slips = runPayslips([pay(1, 'a', 'salary'), pay(2, 'a', 'ot'), pay(3, 'b', 'ot')], run)
  assert.deepEqual(slips.map((s) => [s.emp_id, s.pay_type, s.gross_pay, s.net_pay, s.ot_hours]), [['a', 'salary_ot', 21500.5, 20625.5, 8], ['b', 'ot', 1500.5, 1500.5, 8]])
  const html = payslipHtml({ company: {}, entry: slips[0], employee: null, today: '2026-12-28' })
  assert.match(html, /เงินเดือน \+ OT|เงินเดือนและ OT/)
  assert.match(html, /20,625\.50/)
})

test('cancelled pay, bonus, another run and people not just paid are left out', () => {
  const rows = [pay(1, 'a', 'salary', { status: 'cancelled' }), pay(2, 'a', 'bonus'), pay(3, 'a', 'salary', { pay_date: '2026-12-26' }), pay(4, 'c', 'salary'), pay(5, 'a', 'salary', { run_code: 'X' })]
  assert.deepEqual(runPayslips(rows, run), [])
})

test('the report can be limited to one person', () => {
  const rows = [pay(1, 'a', 'salary'), pay(2, 'a', 'ot'), pay(3, 'b', 'salary'), pay(4, null, 'salary', { emp_name: 'ลาออก' })]
  const one = buildPayrollReport(rows, { person: 'a' })
  assert.deepEqual([one.rows.length, one.people, one.totals.net], [2, 1, 20625.5])
  assert.equal(buildPayrollReport(rows, { person: 'name:ลาออก' }).rows.length, 1)
  assert.equal(buildPayrollReport(rows).rows.length, 4)
})

test('a salary deduction shows on the merged slip and in the report, and both add up', () => {
  const rows = [pay(1, 'a', 'salary', { salary_deduction: 1000, net_pay: 18125 }), pay(2, 'a', 'ot')]
  const [slip] = runPayslips(rows, run)
  const out = payslipHtml({ company: {}, entry: slip, employee: null, today: '2026-12-28' }).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
  assert.match(out, /หักเงินเดือน 1,000\.00.*รวมรายการหัก 1,875\.00.*19,625\.50/)
  const { totals } = buildPayrollReport(rows)
  assert.deepEqual([totals.salaryDeduction, totals.ssf + totals.salaryDeduction, totals.deduct], [1000, 1875, 1875])
})
