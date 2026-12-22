import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const sql = readFileSync(new URL('../supabase/migrations/167_payment_cancel_reversal_approved.sql', import.meta.url), 'utf8')

test('167 patches the four cancel paths and leaves the shared void function alone', () => {
  for (const fn of ['cancel_expense_payment', 'cancel_expense', 'void_payment_preparation', 'set_expense_status']) {
    assert.ok(sql.includes(`('public.${fn}(`), fn)
  }
  assert.doesNotMatch(sql, /function public\.sales_billing_void_journal/)
})
