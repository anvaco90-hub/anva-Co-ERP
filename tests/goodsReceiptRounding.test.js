import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computeGrnFinancials } from '../src/lib/goodsReceiptUtils.js'

const po = { tax_type: 'vat_included', vat_rate: 7, total_amount: 600 }
const poItems = [{ id: 'i1', unit_price: 300 }]
// 300 incl. VAT is stored as a unit cost of 280.37, so cost x qty x 1.07 gives 599.99
const rows = [{ po_item_id: 'i1', qty_received: 2, unit_cost: 280.37 }]

test('VAT-included receipt owes exactly the PO price', () => {
  const f = computeGrnFinancials({ po, poItems, itemsReceived: rows, allReceived: rows })
  assert.equal(f.totalWithVat, 600)
  assert.equal(f.vatAmount, 39.25)
  assert.equal(f.subtotalPreVat, 560.75)
  assert.equal(f.apTotalDebt, 600)
})

test('a unit cost edited on the receipt still wins over the PO price', () => {
  const edited = [{ po_item_id: 'i1', qty_received: 2, unit_cost: 100 }]
  const f = computeGrnFinancials({ po, poItems, itemsReceived: edited, allReceived: edited })
  assert.equal(f.totalWithVat, 214)
})
