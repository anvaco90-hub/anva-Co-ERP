import test from 'node:test'
import assert from 'node:assert/strict'
import { executePoGoodsReceipt } from '../src/lib/goodsReceiptAccounting.js'
import { buildReceivePayloadItems } from '../src/lib/goodsReceiptUtils.js'

// Fresh PO status + items for the guard; records whether the receipt RPC ran.
function fakeClient({ status = 'open', items = [] } = {}) {
  const rpcCalls = []
  const from = (table) => {
    const q = {
      select: () => q,
      eq: () => q,
      maybeSingle: () => Promise.resolve({ data: { status }, error: null }),
      then: (ok, ko) => Promise.resolve({ data: table === 'purchase_order_items' ? items : [], error: null }).then(ok, ko),
    }
    return q
  }
  return { from, rpc: async (name) => (rpcCalls.push(name), { data: null, error: { message: 'stop here' } }), rpcCalls }
}

const po = { id: 'p1', po_no: 'PO-1' }
const line = (qty) => [{ po_item_id: 'i1', item_name: 'สายไฟ', qty_received: qty }]

test('receiving more than the fresh remaining quantity is refused before the RPC', async () => {
  const c = fakeClient({ items: [{ id: 'i1', item_name: 'สายไฟ', quantity: 10, qty_received: 8 }] })
  await assert.rejects(executePoGoodsReceipt({ po, receiveItems: line(3), client: c }), /เกินจำนวนคงเหลือ/)
  assert.deepEqual(c.rpcCalls, [])
})

test('a cancelled PO cannot be received', async () => {
  const c = fakeClient({ status: 'cancelled', items: [{ id: 'i1', quantity: 10, qty_received: 0 }] })
  await assert.rejects(executePoGoodsReceipt({ po, receiveItems: line(1), client: c }), /ยกเลิกแล้ว/)
  assert.deepEqual(c.rpcCalls, [])
})

test('a quantity within the remaining reaches the RPC', async () => {
  const c = fakeClient({ items: [{ id: 'i1', item_name: 'สายไฟ', quantity: 10, qty_received: 8 }] })
  await assert.rejects(executePoGoodsReceipt({ po, receiveItems: line(2), client: c }), { message: 'stop here' })
  assert.deepEqual(c.rpcCalls, ['confirm_goods_receipt'])
})

test('a typed quantity over the remaining is refused, never cut down silently', async () => {
  const poItems = [{ id: 'i1', item_name: 'สายไฟ', quantity: 2, qty_received: 0, unit_price: 100 }]
  const receiveItems = buildReceivePayloadItems({ po, poItems, receiveQtyMap: { i1: '3' } })
  const c = fakeClient({ items: poItems })
  await assert.rejects(executePoGoodsReceipt({ po, receiveItems, client: c }), /เกินจำนวนคงเหลือ/)
  assert.deepEqual(c.rpcCalls, [])
})

test('buildReceivePayloadItems keeps what was typed and skips empty and zero lines', () => {
  const poItems = [
    { id: 'a', quantity: 5, qty_received: 5, unit_price: 100 },
    { id: 'b', quantity: 5, qty_received: 3, unit_price: 100 },
    { id: 'c', quantity: 5, qty_received: 0, unit_price: 100 },
  ]
  const out = buildReceivePayloadItems({ po: { tax_type: 'vat_excluded' }, poItems, receiveQtyMap: { a: '0', b: 9, c: '' } })
  assert.deepEqual(out.map((r) => [r.po_item_id, r.qty_received]), [['b', 9]])
})
