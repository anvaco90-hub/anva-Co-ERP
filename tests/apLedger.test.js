import test from 'node:test'
import assert from 'node:assert/strict'
import { apKpiTotals, isApAwaitingReceipt } from '../src/lib/apLedger.js'

const list = [
  { id: 1, po_id: 'A', total_debt: 642, remaining_amount: 321 }, // received
  { id: 2, po_id: 'B', total_debt: 1070, remaining_amount: 749 }, // deposit paid, no receipt yet
  { id: 3, po_id: null, total_debt: 500, remaining_amount: 500 }, // opening balance, not a PO
]

test('AP KPI totals leave out POs with no receipt', () => {
  assert.deepEqual(apKpiTotals(list, new Set(['A'])), { debt: 1142, remaining: 821 })
})

test('while the receipt set is loading nothing is hidden', () => {
  assert.deepEqual(apKpiTotals(list, null), { debt: 2212, remaining: 1570 })
  assert.equal(isApAwaitingReceipt(list[1], null), false)
})

test('a row without a PO is never awaiting a receipt', () => {
  assert.equal(isApAwaitingReceipt(list[2], new Set()), false)
  assert.equal(isApAwaitingReceipt(list[1], new Set(['A'])), true)
})

test('AP KPI: a cancelled payable adds nothing to debt or remaining', () => {
  const rows = [
    { total_debt: 100, remaining_amount: 40, status: 'partial' },
    { total_debt: 500, remaining_amount: 500, status: 'cancelled' },
  ]
  assert.deepEqual(apKpiTotals(rows), { debt: 100, remaining: 40 })
})
