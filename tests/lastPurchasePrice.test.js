import test from 'node:test'
import assert from 'node:assert/strict'
import { lastPriceOf, pickLastPrices, pickLastReceiptPrices } from '../src/lib/lastPurchasePrice.js'

const row = (name, price, date) => ({ item_name: name, unit_price: price, po: { order_date: date } })

test('pickLastPrices: newest PO wins, name match ignores case and spaces', () => {
  const m = pickLastPrices([
    row('สายไฟ ', 10, '2026-12-01'),
    row('สายไฟ', 12, '2026-12-10'),
    row('SCREW', 3, '2026-11-01'),
  ])
  assert.equal(m.get('สายไฟ'), 12)
  assert.equal(m.get('screw'), 3)
})

test('pickLastPrices: skips zero or missing prices', () => {
  const m = pickLastPrices([row('a', 0, '2026-12-10'), row('a', 5, '2026-12-01'), row('b', null, '2026-12-01')])
  assert.equal(m.get('a'), 5)
  assert.equal(m.has('b'), false)
})

test('the last price is the newest receipt of the item; opening cost only when it was never bought', () => {
  const lot = (item_id, unit_cost, received_date, created_at) => ({ item_id, unit_cost, received_date, created_at })
  const m = pickLastReceiptPrices([
    lot('a', 170, '2026-12-25', '2026-12-25T10:00:00.5+00:00'),
    lot('a', 150, '2026-12-25', '2026-12-25T09:00:00+00:00'), // same day: the later entry wins
    lot('b', 90, '2026-12-20', '2026-12-26T09:00:00+00:00'), // backdated entry does not win
    lot('b', 80, '2026-12-24', '2026-12-24T09:00:00+00:00'),
    lot('c', 5, '2026-12-01', '2026-12-01T09:00:00+00:00'),
    lot('c', 0, '2026-12-25', '2026-12-25T09:00:00+00:00'),
  ])
  assert.equal(lastPriceOf({ id: 'a', avg_unit_cost: 154 }, m), 170)
  assert.equal(lastPriceOf({ id: 'b', avg_unit_cost: 85 }, m), 80)
  assert.equal(lastPriceOf({ id: 'c', avg_unit_cost: 1 }, m), 5)
  assert.equal(lastPriceOf({ id: 'd', avg_unit_cost: 20 }, m), 20)
  assert.equal(lastPriceOf({ id: 'a', avg_unit_cost: 154 }, null), null) // not loaded: never show another number as the last price
})
