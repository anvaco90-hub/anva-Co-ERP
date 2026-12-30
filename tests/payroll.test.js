import { test } from 'node:test'
import assert from 'node:assert/strict'
import { savePayrollRun, fetchPayrollTaxRows, payrollDeleteBlock } from '../src/lib/payroll.js'

function fakeDb(error = null) {
  const log = []
  return {
    log,
    from: (table) => ({
      insert: async (rows) => (log.push({ table, rows }), { error }),
    }),
  }
}

const entry = { runCode: 'PAY-1', empName: 'ก', baseSalary: 20000, otHours: 2, otRate: 150, commission: 1000, ssfEmployee: 750, whtAmount: 100 }

test('a payroll run is one insert into payroll_entries and nothing in accounting', async () => {
  const db = fakeDb()
  await savePayrollRun([entry, { ...entry, empName: 'ข' }], db)
  assert.equal(db.log.length, 1)
  assert.equal(db.log[0].table, 'payroll_entries')
  assert.equal(db.log[0].rows.length, 2)
  assert.equal(db.log[0].rows[0].gross_pay, 21300)
  assert.equal(db.log[0].rows[0].net_pay, 20450)
})

test('a failed insert is reported to the caller', async () => {
  await assert.rejects(savePayrollRun([entry], fakeDb({ message: 'boom' })), { message: 'boom' })
})

test('an overlapping-period refusal from the database (169) is reported in Thai', async () => {
  const db = fakeDb({ code: '23P01', message: 'conflicting key value violates exclusion constraint "payroll_entries_no_overlap"' })
  await assert.rejects(savePayrollRun([entry], db), /งวดที่ทับซ้อน/)
})

// a query builder that answers range() from `rows`
const fakeQuery = (rows, seen = []) => {
  const q = {
    select: () => q, order: () => q, limit: () => Promise.resolve({ data: rows.slice(0, 1), error: null }),
    eq: (...a) => { seen.push(['eq', ...a]); return q }, gte: (...a) => { seen.push(['gte', ...a]); return q },
    range: (from, to) => Promise.resolve({ data: rows.slice(from, to + 1), error: null }),
  }
  return q
}

test('the yearly tax read pages past the 1000 row limit', async () => {
  const rows = Array.from({ length: 1500 }, (_, i) => ({ emp_id: `e${i}` }))
  const res = await fetchPayrollTaxRows(2026, { rpc: () => fakeQuery(rows) })
  assert.equal(res.data.length, 1500)
})

test('an employee paid this year or last year cannot be deleted', async () => {
  const seen = []
  const db = { from: () => fakeQuery([{ id: 'p1' }], seen) }
  assert.match(await payrollDeleteBlock('e1', db, new Date('2026-12-15')), /พ้นสภาพ/)
  assert.deepEqual(seen, [['eq', 'emp_id', 'e1'], ['eq', 'status', 'paid'], ['gte', 'pay_date', '2025-01-01']])
  assert.equal(await payrollDeleteBlock('e1', { from: () => fakeQuery([]) }), '')
})

test('a failed payroll check stops the delete', async () => {
  const q = { select: () => q, eq: () => q, gte: () => q, limit: () => Promise.resolve({ data: null, error: new Error('offline') }) }
  await assert.rejects(payrollDeleteBlock('e1', { from: () => q }), /offline/)
})

import { computePayrollTotals, deptReportDeduction, DEPT_REPORT_RATE, splitPayrollEntry } from '../src/lib/payroll.js'

test('หักกรมรายงาน is 0.025% of salary', () => {
  assert.equal(DEPT_REPORT_RATE, 0.00025)
  assert.equal(deptReportDeduction(30000), 7.5)
})

test('bonus adds to gross and หักกรมรายงาน comes off net', () => {
  assert.deepEqual(
    computePayrollTotals({ baseSalary: 30000, bonus: 1000, ssfEmployee: 875, whtAmount: 0, deptReport: 7.5 }),
    { grossPay: 31000, netPay: 30117.5 },
  )
})

const full = { empId: 'e1', empName: 'ก', baseSalary: 30000, otHours: 2, otRate: 100, diligenceBonus: 500, commission: 200,
  ssfEmployee: 875, ssfEmployer: 875, deptReport: 7.5, whtAmount: 300, otWhtAmount: 20 }

test('salary + OT on the same day splits into a salary row and an OT row', () => {
  const [s, o, ...rest] = splitPayrollEntry(full, 'salary_ot')
  assert.equal(rest.length, 0)
  assert.equal(s.payType, 'salary')
  assert.equal(s.otHours, 0)
  assert.equal(s.baseSalary, 30000)
  assert.equal(s.whtAmount, 300)
  assert.equal(o.payType, 'ot')
  assert.equal(o.otHours, 2)
  assert.equal(o.otRate, 100)
  assert.equal(o.baseSalary, 0)
  assert.equal(o.diligenceBonus, 0)
  assert.equal(o.ssfEmployee, 0)
  assert.equal(o.ssfEmployer, 0)
  assert.equal(o.deptReport, 0)
  assert.equal(o.whtAmount, 20)
})

test('no OT row when there is no paid OT', () => {
  const rows = splitPayrollEntry({ ...full, otHours: 0 }, 'salary_ot')
  assert.deepEqual(rows.map((r) => r.payType), ['salary'])
  assert.deepEqual(splitPayrollEntry({ ...full, otHours: 0 }, 'ot'), [])
})

test('OT-only and salary-only modes keep one part', () => {
  assert.deepEqual(splitPayrollEntry(full, 'ot').map((r) => r.payType), ['ot'])
  assert.deepEqual(splitPayrollEntry(full, 'salary').map((r) => r.payType), ['salary'])
})

test('every saved row carries its pay_type, bonus and หักกรมรายงาน', async () => {
  const db = fakeDb()
  await savePayrollRun([...splitPayrollEntry(full, 'salary_ot'), { empId: 'e2', empName: 'ข', payType: 'bonus', bonus: 1000, whtAmount: 50 }], db)
  const rows = db.log[0].rows
  assert.deepEqual(rows.map((r) => r.pay_type), ['salary', 'ot', 'bonus'])
  assert.equal(rows[0].dept_report_deduction, 7.5)
  assert.equal(rows[0].net_pay, 30000 + 500 + 200 - 875 - 300 - 7.5)
  assert.equal(rows[1].net_pay, 200 - 20)
  assert.equal(rows[2].bonus, 1000)
  assert.equal(rows[2].gross_pay, 1000)
  assert.equal(rows[2].net_pay, 950)
})

test('the OT row keeps its own note, not the absence note of the salary row', () => {
  const [s, o] = splitPayrollEntry({ ...full, notes: 'ธ.ค. · หักขาดงาน 2 วัน', otNotes: 'ธ.ค.' }, 'salary_ot')
  assert.equal(s.notes, 'ธ.ค. · หักขาดงาน 2 วัน')
  assert.equal(o.notes, 'ธ.ค.')
  assert.equal('otNotes' in s, false)
})

test('หักกรมรายงาน follows an edited rate', () => {
  assert.equal(deptReportDeduction(30000, 0.0005), 15)
  assert.equal(deptReportDeduction(30000, 0), 0)
})

test('a salary deduction comes off net only, once, and is sent only for the person who has one', async () => {
  const db = fakeDb()
  await savePayrollRun(splitPayrollEntry({ ...full, salaryDeduction: 1000 }, 'salary_ot'), db)
  const [s, o] = db.log[0].rows
  assert.equal(s.salary_deduction, 1000)
  assert.equal(s.gross_pay, 30700)
  assert.equal(s.net_pay, 30700 - 875 - 300 - 7.5 - 1000)
  assert.equal('salary_deduction' in o, false)
  assert.equal(o.net_pay, 180)
  const plain = fakeDb()
  await savePayrollRun(splitPayrollEntry({ ...full, salaryDeduction: 0 }, 'salary'), plain)
  assert.equal('salary_deduction' in plain.log[0].rows[0], false)
})
