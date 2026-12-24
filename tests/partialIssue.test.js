import { test } from 'node:test'
import assert from 'node:assert/strict'
import { issueAfterReceipt } from '../src/lib/autoIssue.js'
import { executeQuotationDirectStockIssue } from '../src/lib/quotationStockCheck.js'

// demand 5 (two lines of the same item) plus an item with nothing in the store
const quotationItems = [
  { item_id: 'a', item_name: 'สายไฟ', quantity: 3 },
  { item_id: 'a', item_name: 'สายไฟ', quantity: 2 },
  { item_id: 'b', item_name: 'ท่อ', quantity: 4 },
]

async function receive(stock, issuedBefore) {
  const sent = []
  const from = (table) => {
    const data = table === 'quotations' ? { id: 'q1', quotation_no: 'QT-1' } : quotationItems
    const chain = { select: () => chain, eq: () => chain, single: () => chain, then: (ok) => Promise.resolve({ data, error: null }).then(ok) }
    return chain
  }
  const rpc = async (_name, args) => (sent.push(args.p_items), { data: 'iss' })
  const msg = await issueAfterReceipt('q1', null, {
    client: { from },
    fetchDocs: async () => ({
      issues: issuedBefore ? [{ approval_status: 'อนุมัติแล้ว', stock_issue_items: [{ item_id: 'a', quantity: issuedBefore }] }] : [],
    }),
    issueStock: (args) => executeQuotationDirectStockIssue({ ...args, client: { rpc } }),
    readAll: async () => ({ data: [{ id: 'a', item_name: 'สายไฟ', qty_on_hand: stock }, { id: 'b', item_name: 'ท่อ', qty_on_hand: 0 }], error: null }),
  })
  return { msg, sent }
}

test('short stock issues only what is on hand, and skips the item with none', async () => {
  const { msg, sent } = await receive(2, 0)
  assert.deepEqual(sent, [[{ item_id: 'a', quantity: 2 }]])
  assert.match(msg, /รวม 2 ชิ้น/)
})

test('the next receipt issues only the remainder, not the whole demand again', async () => {
  const { sent } = await receive(10, 2)
  assert.deepEqual(sent, [[{ item_id: 'a', quantity: 3 }]])
})

test('nothing on hand while goods are still owed issues nothing and says so', async () => {
  const { msg, sent } = await receive(0, 2)
  assert.deepEqual(sent, [])
  assert.match(msg, /ยังไม่ได้เบิก/)
})
