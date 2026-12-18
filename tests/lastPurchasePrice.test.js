import test from 'node:test'
import assert from 'node:assert/strict'
import { pickLastPrices } from '../src/lib/lastPurchasePrice.js'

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
