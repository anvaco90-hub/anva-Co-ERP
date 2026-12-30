import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { cancelPayrollRun } from '../src/lib/payroll.js'
import { buildPayrollBankCsvRows } from '../src/lib/hrUtils.js'

test('cancelling a payroll run calls the RPC with the run, pay date and reason', async () => {
  const calls = []
  const db = { rpc: async (fn, args) => (calls.push([fn, args]), { data: 3, error: null }) }
  assert.equal(await cancelPayrollRun({ runCode: 'PAY-202612', payDate: '2026-12-25', reason: ' กรอกผิด ' }, db), 3)
  assert.deepEqual(calls, [['cancel_payroll_run', { p_run_code: 'PAY-202612', p_pay_date: '2026-12-25', p_reason: 'กรอกผิด', p_pay_type: 'salary' }]])
})

test('cancelling without a reason sends nothing, and a database error is not swallowed', async () => {
  const calls = []
  await assert.rejects(cancelPayrollRun({ runCode: 'A', payDate: '2026-12-25', reason: '  ' }, { rpc: async () => calls.push(1) }), /เหตุผล/)
  assert.equal(calls.length, 0)
  const db = { rpc: async () => ({ error: { message: 'ยื่น ภ.ง.ด.1 แล้ว' } }) }
  await assert.rejects(cancelPayrollRun({ runCode: 'A', payDate: '2026-12-25', reason: 'x' }, db), /ยื่น/)
})

test('the bank transfer file never pays a cancelled payroll line', () => {
  const rows = buildPayrollBankCsvRows([
    { run_code: 'A', emp_name: 'ก', net_pay: 100, status: 'paid' },
    { run_code: 'A', emp_name: 'ข', net_pay: 200, status: 'cancelled' },
  ])
  assert.deepEqual(rows.map((r) => r.ชื่อพนักงาน), ['ก'])
})

test('migration 212 guards the cancel: hr only, reason, filed returns, not for anon', () => {
  const sql = readFileSync(new URL('../supabase/migrations/212_cancel_payroll_run.sql', import.meta.url), 'utf8')
    .replace(/^\s*--.*$/gm, '')
  assert.match(sql, /can_write\('hr'\)/)
  assert.match(sql, /tax_filings/)
  assert.match(sql, /status\s*=\s*'cancelled'/)
  assert.match(sql, /revoke all on function public\.cancel_payroll_run\(text, date, text\) from public, anon/)
  assert.match(sql, /security definer set search_path = public/)
})

test('cancelling a bonus run sends its pay type so salary and OT of the same run stay paid', async () => {
  const calls = []
  const db = { rpc: async (fn, args) => (calls.push(args), { data: 1, error: null }) }
  await cancelPayrollRun({ runCode: 'PAY-1', payDate: '2026-12-31', reason: 'x', payType: 'bonus' }, db)
  assert.equal(calls[0].p_pay_type, 'bonus')
})
