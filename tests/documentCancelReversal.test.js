import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (f) => readFileSync(new URL(`../supabase/migrations/${f}`, import.meta.url), 'utf8')
const sql = read('../superseded/170_document_cancel_reversal_approved.sql')

// each anchor must be a line of the latest repo definition, or the migration aborts on the database
test('170 anchors each appear exactly once in the function they patch', () => {
  const body = (file, fn) => {
    const s = read(file)
    const from = s.indexOf(`create or replace function public.${fn}(`)
    assert.ok(from >= 0, fn)
    return s.slice(from, s.indexOf('$$;', from))
  }
  const count = (text, part) => text.split(part).length - 1
  const sales = body('122_bl_partial_receipts.sql', 'cancel_sales_document')
  const expense = body('058_expenses_documents.sql', 'update_expense')
  const gr = read('102_cancel_po_with_reversal.sql')
  const anchors = [...sql.matchAll(/^\s+'(perform (?:sales_billing_void_journal|expense_post_journal)[^']*)',$/gm)].map((m) => m[1])
  assert.equal(anchors.length, 6)
  for (const a of anchors) {
    const target = a.includes('v_gr') ? gr : a.includes('v_exp') || a.includes('expense_post') ? expense : sales
    assert.equal(count(target, a), 1, a)
  }
})
