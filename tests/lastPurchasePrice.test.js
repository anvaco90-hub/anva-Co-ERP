import test from 'node:test'
import assert from 'node:assert/strict'
import { lastPriceOf, pickLastPrices } from '../src/lib/lastPurchasePrice.js'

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

test('pickLastPrices: a price that includes VAT is given before VAT', () => {
  const po = (tax_type, vat_rate) => ({ order_date: '2026-12-01', tax_type, vat_rate })
  const m = pickLastPrices([
    { item_name: 'a', unit_price: 107, po: po('vat_included', 7) },
    { item_name: 'b', unit_price: 107, po: po('vat_excluded', 7) },
    { item_name: 'c', unit_price: 107, po: po('vat_included', 0) },
  ])
  assert.deepEqual([m.get('a'), m.get('b'), m.get('c')], [100, 107, 107])
})

test('pickLastPrices: two purchases on one day, the one made later wins', () => {
  const at = (price, created_at) => ({ item_name: 'a', unit_price: price, po: { order_date: '2026-12-25', created_at } })
  assert.equal(pickLastPrices([at(150, '2026-12-25T09:00:00+00:00'), at(170, '2026-12-25T10:00:00.5+00:00')]).get('a'), 170)
  assert.equal(pickLastPrices([at(170, '2026-12-25T10:00:00.5+00:00'), at(150, '2026-12-25T09:00:00+00:00')]).get('a'), 170)
})

test('lastPriceOf: what was paid last; the entered cost only when it was never bought', () => {
  assert.equal(lastPriceOf({ last_unit_cost: 120, avg_unit_cost: 137 }), 120)
  assert.equal(lastPriceOf({ last_unit_cost: null, avg_unit_cost: 20 }), 20)
  assert.equal(lastPriceOf({}), 0)
  assert.equal(lastPriceOf(null), 0)
})
