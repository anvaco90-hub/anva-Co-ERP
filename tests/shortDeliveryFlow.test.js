import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computeQuotationWorkflow } from '../src/lib/salesFlowUtils.js'
import { checkQuotationStock, summarizeQuotationStock } from '../src/lib/quotationStockCheck.js'

const flow = ({ stock, issued, pos = [{ id: 'po1', status: 'received' }] }) =>
  computeQuotationWorkflow({
    quotation: { status: 'approved' },
    pos,
    issues: issued ? [{ id: 'i1', approval_status: 'อนุมัติแล้ว' }] : [],
    stockSummary: summarizeQuotationStock(checkQuotationStock(
      [{ item_id: 'a', item_name: 'สายไฟ', quantity: 5 }],
      [{ id: 'a', item_name: 'สายไฟ', qty_on_hand: stock }],
      new Map([['a', issued]]),
    )),
  })

for (const [name, args] of [
  ['short after a partial issue', { stock: 0, issued: 3 }],
  ['rest is in the store but not issued', { stock: 9, issued: 3 }],
  ['nothing issued and nothing on hand', { stock: 0, issued: 0 }],
]) {
  test(`all POs received, ${name}: delivery is not complete`, () => {
    const wf = flow(args)
    assert.equal(wf.step4State, 'in_progress')
    assert.doesNotMatch(wf.step5Detail, /ส่งมอบของครบ/)
  })
}

test('all POs received and everything issued: delivery is complete', () => {
  const wf = flow({ stock: 0, issued: 5 })
  assert.equal(wf.step4State, 'done')
  assert.match(wf.step5Detail, /ส่งมอบของครบ/)
})

test('no linked PO, restocked after a partial issue: delivery is not complete', () => {
  const wf = flow({ stock: 9, issued: 3, pos: [] })
  assert.equal(wf.step4State, 'in_progress')
  assert.match(wf.step4Badge, /ค้างส่ง 1/)
  assert.doesNotMatch(wf.step5Detail, /ส่งมอบของครบ/)
})

test('no linked PO and everything issued: delivery is complete', () => {
  assert.equal(flow({ stock: 0, issued: 5, pos: [] }).step4State, 'done')
})
