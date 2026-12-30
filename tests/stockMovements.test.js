import { test } from 'node:test'
import assert from 'node:assert/strict'
import { stockMovementsOf } from '../src/lib/stockMovements.js'

// G3: the stock report's in/out/adjust columns; every cancel and return must count once
test('receipts in, posted issues out, adjustments by their own row', () => {
  const m = stockMovementsOf({
    lots: [
      { item_id: 'X', lot_type: 'receipt', qty_received: 10 },
      { item_id: 'X', lot_type: 'migration', qty_received: 2 },
      { item_id: 'X', lot_type: 'adjustment', qty_received: 3 }, // return lot: counted through its adjustment row
      { item_id: 'X', lot_type: 'adjustment', qty_received: 4 }, // pre-176 cancel restore: undone with its issue
    ],
    issues: [
      { approval_status: 'อนุมัติแล้ว', stock_issue_items: [{ item_id: 'X', quantity: 5 }] },
      { approval_status: 'ยกเลิก', stock_issue_items: [{ item_id: 'X', quantity: 4 }] },
      { approval_status: 'รออนุมัติ', stock_issue_items: [{ item_id: 'X', quantity: 9 }] },
    ],
    adjustments: [
      { item_id: 'X', qty_before: 7, qty_after: 10 },
      { item_id: 'X', qty_before: 10, qty_after: 9 },
    ],
  })
  assert.deepEqual(m.X, { inQty: 12, outQty: 5, adjQty: 2 })
})

test('borrowed lots are counted through the loan moves, once; a missing quantity moved nothing', () => {
  const m = stockMovementsOf({
    lots: [{ item_id: 'X', lot_type: 'borrow', qty_received: 10 }],
    loanMoves: [
      { item_id: 'X', qty: 10 },
      { item_id: 'X', qty: -4 },
      { item_id: 'X', qty: -3, is_shortage: true },
    ],
  })
  assert.deepEqual(m.X, { inQty: 10, outQty: 4, adjQty: 0 })
})
