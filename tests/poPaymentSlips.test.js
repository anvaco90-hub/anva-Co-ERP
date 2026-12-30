import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (f) => readFileSync(new URL(`../supabase/migrations/${f}`, import.meta.url), 'utf8')

// each anchor must appear once in the latest repo definition, or the migration aborts on the database
test('229 anchors each appear exactly once in pay_po_ap', () => {
  const src = read('143_pay_po_ap_deposit_check.sql')
  const from = src.indexOf('create or replace function public.pay_po_ap(')
  assert.ok(from >= 0)
  const body = src.slice(from, src.indexOf('$$;', from))
  const anchors = [...read('229_po_payment_slips.sql').matchAll(/v_(?:col|val) constant text := '(.*)';/g)].map((m) => m[1].replaceAll("''", "'"))
  assert.equal(anchors.length, 2)
  for (const a of anchors) assert.equal(body.split(a).length - 1, 1, a)
})

test('230 anchor appears exactly once in reimburse_expense_advance', () => {
  const [, raw] = read('230_reimburse_slip_reference.sql').match(/v_anchor constant text := '(.*)';/)
  assert.equal(read('168_reimburse_expense_advance.sql').split(raw.replaceAll("''", "'")).length - 1, 1)
})
