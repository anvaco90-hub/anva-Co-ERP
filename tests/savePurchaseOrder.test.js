import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

test('POForm saves a PO through save_purchase_order only: no second UPDATE, no direct insert fallback', () => {
  const src = read('src/pages/purchasing/POForm.jsx')
  assert.match(src, /rpc\('save_purchase_order'/)
  assert.doesNotMatch(src, /applyExtraFields/)
  assert.doesNotMatch(src, /\.from\('purchase_orders'\)\s*\.insert/)
  assert.doesNotMatch(src, /\.from\('purchase_order_items'\)\s*\.insert/)
})

test('save_purchase_order sets every extra field POForm sends', () => {
  const sql = read('supabase/migrations/135_save_purchase_order.sql')
  const src = read('src/pages/purchasing/POForm.jsx')
  const block = src.slice(src.indexOf('const extraFields = {'), src.indexOf('}', src.indexOf('custom_vendor_name:')))
  const sent = [...block.matchAll(/^\s{8}(\w+):/gm)].map((m) => m[1])
  assert.ok(sent.length >= 28)
  // columns added later are patched into the live body by their own migration
  const patched = read('supabase/migrations/196_po_budget_category.sql')
  for (const col of sent) assert.match(sql + patched, new RegExp(`\\b${col} = (case when p_extra \\? '+${col}'+ then )?r\\.${col}\\b`), `${col} missing in 135 / 196`)
})

test('POForm leaves the payment state and AP re-sync of an edited PO to the RPC (136)', () => {
  const src = read('src/pages/purchasing/POForm.jsx')
  assert.doesNotMatch(src, /from\('accounts_payable'\)\s*\.(update|insert|delete|upsert)/)
  const sql = read('supabase/migrations/139_save_purchase_order_returns_state.sql')
  assert.match(sql, /select \* into v_po from purchase_orders where id = p_po_id for update/)
  assert.match(sql, /update accounts_payable set/)
  // one write of the PO row for the extra fields: remaining_amount and payment_status are set inside it, not by later updates
  assert.equal(sql.split('update public.purchase_orders po set').length, 2)
  assert.doesNotMatch(sql, /update purchase_orders set (remaining_amount|payment_status)/)
})

test('a direct PO number always comes from next_doc_no: no random fallback in the live function body (137)', () => {
  const sql = read('supabase/migrations/137_save_purchase_order_no_random_number.sql')
  assert.match(sql, /v_po_no := public\.next_doc_no\('PO'\);/)
  assert.doesNotMatch(sql.split('begin;')[1], /random\(\)/)
  assert.doesNotMatch(read('supabase/migrations/139_save_purchase_order_returns_state.sql').split('begin;')[1], /random\(\)/)
})

test('save_purchase_order returns the state the form needs and POForm builds its warning from it (139)', () => {
  const sql = read('supabase/migrations/139_save_purchase_order_returns_state.sql')
  assert.match(sql, /returns jsonb/)
  assert.match(sql, /drop function if exists public\.save_purchase_order/)
  assert.match(sql, /jsonb_build_object\('id', v_id, 'had_payment', v_had_payment, 'paid', v_paid, 'owed', v_remaining\)/)
  const src = read('src/pages/purchasing/POForm.jsx')
  assert.match(src, /saved\?\.had_payment/)
  assert.doesNotMatch(src, /rawRemaining|paidSoFar/)
})
