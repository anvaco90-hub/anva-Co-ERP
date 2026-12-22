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
