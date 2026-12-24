import { test } from 'node:test'
import assert from 'node:assert/strict'
import { issueAfterReceipt } from '../src/lib/autoIssue.js'
import { buildIssuedQtyByItemId, executeQuotationDirectStockIssue } from '../src/lib/quotationStockCheck.js'

const inventoryItems = [{ id: 'inv-1', item_name: 'สายไฟ', qty_on_hand: 5 }]
const quotationItems = [
  { item_id: 'inv-1', item_name: 'สายไฟ', quantity: 2 },
  { item_name: 'ค่าแรง', unit: 'งาน', quantity: 1 },
]
const issue = (issued) =>
  executeQuotationDirectStockIssue({
    quotation: { id: 'q1', quotation_no: 'QT-1' },
    quotationItems,
    inventoryItems,
    alreadyIssuedQtyByItemId: new Map([['inv-1', issued]]),
    client: { rpc: async () => assert.fail('must not issue') },
  })

test('everything already delivered is reported as delivered, not as missing stock', async () => {
  const res = await issue(2)
  assert.equal(res.reason, 'already_delivered')
  assert.match(res.message, /ครบ/)
})

test('a line still owed with no stock keeps the no-stock answer', async () => {
  inventoryItems[0].qty_on_hand = 0
  assert.equal((await issue(1)).reason, 'no_issuable_lines')
  inventoryItems[0].qty_on_hand = 5
})

test('after a receipt, a fully delivered quotation does not send the user to issue again', async () => {
  const q = { select: () => q, eq: () => q, single: () => q, then: (ok) => Promise.resolve({ data: { id: 'q1' }, error: null }).then(ok) }
  const msg = await issueAfterReceipt('q1', null, {
    client: { from: () => q },
    fetchDocs: async () => ({ issues: [] }),
    issueStock: async () => ({ ok: false, reason: 'already_delivered', message: 'ส่งครบแล้ว' }),
    readAll: async () => ({ data: [], error: null }),
  })
  assert.match(msg, /ส่งครบแล้ว/)
  assert.doesNotMatch(msg, /ยังไม่ได้เบิก|หน้าเบิกของ/)
})

test('a pending issue counts as covered but is not claimed as delivered', async () => {
  inventoryItems[0].qty_on_hand = 5
  const pending = [{ approval_status: 'รออนุมัติ', stock_issue_items: [{ item_id: 'inv-1', quantity: 2 }] }]
  const res = await issue(buildIssuedQtyByItemId(pending).get('inv-1'))
  assert.equal(res.reason, 'already_delivered')
  assert.match(res.message, /รออนุมัติ/)
  assert.doesNotMatch(res.message, /ส่งมอบลูกค้าครบ/)
})
