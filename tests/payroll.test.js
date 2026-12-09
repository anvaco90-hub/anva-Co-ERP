import { test } from 'node:test'
import assert from 'node:assert/strict'
import { savePayrollRun } from '../src/lib/payroll.js'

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
