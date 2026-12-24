import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const sql = readFileSync(new URL('../supabase/migrations/206_stock_money_rpc_only.sql', import.meta.url), 'utf8').replace(/^\s*--.*$/gm, '')

test('migration 206 guards all six stock and money tables against direct writes', () => {
  for (const t of ['inventory_items', 'stock_lots', 'stock_adjustments', 'purchase_orders', 'payment_transactions', 'credit_notes']) {
    assert.match(sql, new RegExp(`before insert or update or delete on public\\.${t}\\s+for each row execute function public\\.rpc_only_writes\\(\\)`), t)
  }
})

// current_user only tells callers apart while the trigger function runs as the caller
test('migration 206: the guard is security invoker', () => {
  assert.doesNotMatch(sql, /security definer/)
  assert.match(sql, /current_user not in \('authenticated', 'anon'\)/)
})

// what the pages still write directly: PO quotation file, item master data, new item with no stock
test('migration 206 keeps the direct writes the pages make', () => {
  assert.match(sql, /quotation_url/)
  assert.match(sql, /new\.qty_on_hand is not distinct from old\.qty_on_hand/)
  assert.match(sql, /coalesce\(new\.qty_on_hand, 0\) = 0 and coalesce\(new\.avg_unit_cost, 0\) = 0/)
})
