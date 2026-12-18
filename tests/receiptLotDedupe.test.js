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
