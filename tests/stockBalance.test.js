import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { balanceByItem, balanceDate, bookComparison, itemsAtBalance } from '../src/lib/stockBalance.js'

const lot = (item_id, received_date, qty, value) => ({ item_id, lot_id: `${item_id}-${received_date}`, received_date, qty, value })

test('lots are grouped per item, oldest first, with their own unit cost', () => {
  const b = balanceByItem([lot('a', '2026-12-15', 2, 340), lot('a', '2026-12-01', 8, 1200), lot('b', '2026-12-02', 1, 0.1), lot('b', '2026-12-03', 1, 0.2)])
  assert.equal(b.a.qty, 10)
  assert.equal(b.a.value, 1540)
  assert.deepEqual(b.a.lots.map((l) => [l.qty, l.unitCost]), [[8, 150], [2, 170]])
  assert.equal(b.b.value, 0.3) // satang, not 0.30000000000000004
})

test('the balance date is the end of the period, never later than today', () => {
  const today = '2027-01-05'
  const startDate = '2026-12-26'
  assert.deepEqual(balanceDate({ end: '2026-12-31', today, startDate }), { date: '2026-12-31', isFuture: false, beforeStart: false })
  assert.deepEqual(balanceDate({ end: '2027-12-31', today, startDate }), { date: today, isFuture: true, beforeStart: false })
  assert.equal(balanceDate({ end: '2026-11-30', today, startDate }).beforeStart, true)
  assert.equal(balanceDate({ end: startDate, today, startDate }).beforeStart, false)
  assert.equal(balanceDate({ end: null, today, startDate }).date, today)
})

test('the difference includes journals that wait for approval', () => {
  assert.deepEqual(bookComparison(1540, { approved: 1500, pending: 50 }), { book: 1550, pending: 50, difference: -10 })
  assert.equal(bookComparison(14175.14, { approved: 14176.03, pending: 0 }).difference, -0.89)
  assert.equal(bookComparison(1540, null), null)
})

test('the item list carries the quantity of the balance date, not of today', () => {
  const byItem = balanceByItem([lot('a', '2026-12-01', 8, 1200), lot('gone', '2026-12-01', 1, 5)])
  const rows = itemsAtBalance([{ id: 'a', qty_on_hand: 0 }, { id: 'b', qty_on_hand: 7 }], byItem)
  assert.deepEqual(rows.map((r) => [r.id, r.qty_on_hand]), [['a', 8], ['b', 0], ['gone', 1]])
  assert.equal(rows[2].item_name, 'วัสดุที่ถูกลบแล้ว')
})

test('the stock report reads the balance by lot and no average cost', () => {
  const src = readFileSync(new URL('../src/components/reports/InventoryReportModal.jsx', import.meta.url), 'utf8')
  assert.doesNotMatch(src, /avg_unit_cost|ต้นทุนเฉลี่ย/)
  assert.match(src, /rpc\('stock_balance_at'/)
  assert.match(src, /printDisabled=\{!balanceReady/)
})
