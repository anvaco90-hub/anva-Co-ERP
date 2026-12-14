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
  for (const col of sent) assert.match(sql, new RegExp(`\\b${col} = r\\.${col}\\b`), `${col} missing in 135`)
})
