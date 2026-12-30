import test from 'node:test'
import assert from 'node:assert/strict'
import { dedupeReceiptLots } from '../src/lib/receiptLotDedupe.js'

const grnLot = (id, cost = 28.04) => ({
  id, item_id: 'i1', received_date: '2026-12-18', qty_received: 1, unit_cost: cost,
  goods_receipt_items: { goods_receipts: { grn_no: 'RI-25' } },
})
const directLot = (id, cost) => ({
  id, item_id: 'i1', received_date: '2026-12-18', qty_received: 1, unit_cost: cost,
  goods_receipt_items: null,
})

test('direct stock-in at a different price is kept next to a same-day same-qty GRN lot', () => {
  const out = dedupeReceiptLots([grnLot('g'), directLot('d', 30)])
  assert.deepEqual(out.map((r) => r.id), ['g', 'd'])
})

test('direct lot matching a GRN lot on day, item, qty and price is the ghost copy: dropped', () => {
  const out = dedupeReceiptLots([grnLot('g'), directLot('d', 28.04)])
  assert.deepEqual(out.map((r) => r.id), ['g'])
})

test('two identical direct lots collapse to one', () => {
  const out = dedupeReceiptLots([directLot('a', 30), directLot('b', 30)])
  assert.equal(out.length, 1)
})

import { receiptTotalValue } from '../src/lib/receiptLotDedupe.js'

test('receiptTotalValue counts only real receipts, not adjustments or opening balances', () => {
  const rows = [
    { lot_type: 'receipt', qty_received: 2, unit_cost: 100 },
    { lot_type: 'adjustment', qty_received: 6, unit_cost: 690 },
    { lot_type: 'migration', qty_received: 1, unit_cost: 50 },
    { qty_received: 1, unit_cost: 10 },
  ]
  assert.equal(receiptTotalValue(rows), 210)
})

import { filterReceiptView, isRealReceipt, withLotJournals } from '../src/lib/receiptLotDedupe.js'

const mix = [
  { id: 'a', lot_type: 'receipt', grn_item_id: 'g1' },
  { id: 'b', lot_type: 'receipt', grn_item_id: null },
  { id: 'c', lot_type: 'adjustment', grn_item_id: null },
  { id: 'd', lot_type: 'migration', grn_item_id: null },
]
const ids = (rs) => rs.map((r) => r.id).join('')

test('isRealReceipt: receipt and missing lot_type count, adjustment and migration do not', () => {
  assert.equal(isRealReceipt({ lot_type: 'receipt' }), true)
  assert.equal(isRealReceipt({}), true)
  assert.equal(isRealReceipt({ lot_type: 'adjustment' }), false)
  assert.equal(isRealReceipt({ lot_type: 'migration' }), false)
})

test('filterReceiptView: store view keeps all, accounting view keeps only journal-posted lots', () => {
  assert.equal(ids(filterReceiptView(mix, { view: 'business', source: 'all' })), 'abcd')
  assert.equal(ids(filterReceiptView(mix, { view: 'accounting', source: 'all' })), 'ac')
})

test('filterReceiptView: a direct stock-in lot with an STK-IN journal shows in the accounting view (177)', () => {
  const rows = [...mix, { id: 'e', lot_type: 'receipt', grn_item_id: null, jv_no: 'JV1' }]
  assert.equal(ids(filterReceiptView(rows, { view: 'accounting', source: 'all' })), 'ace')
})

test('withLotJournals: direct stock-in is matched by lot id, opening stock by item id', () => {
  const lots = [
    { id: 'l1', item_id: 'i1', lot_type: 'receipt' },
    { id: 'l2', item_id: 'i2', lot_type: 'migration' },
    { id: 'l3', item_id: 'i2', lot_type: 'receipt' }, // same item as the opening stock, no journal of its own
    { id: 'l4', item_id: 'i4', lot_type: 'migration' }, // saved before 209
    { id: 'l5', item_id: 'i2', lot_type: 'borrow' },
  ]
  const jvs = [
    { reference_type: 'STK-IN', reference_id: 'l1', entry_no: 'JV1' },
    { reference_type: 'MANUAL', reference_id: 'i2', entry_no: 'JV2' },
  ]
  assert.deepEqual(withLotJournals(lots, jvs).map((r) => r.jv_no), ['JV1', 'JV2', null, null, null])
})

test('filterReceiptView: source filter', () => {
  assert.equal(ids(filterReceiptView(mix, { view: 'business', source: 'receipt' })), 'ab')
  assert.equal(ids(filterReceiptView(mix, { view: 'business', source: 'adjustment' })), 'c')
  assert.equal(ids(filterReceiptView(mix, { view: 'business', source: 'migration' })), 'd')
})
