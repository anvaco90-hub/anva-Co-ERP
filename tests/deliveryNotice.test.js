import { it } from 'node:test'
import assert from 'node:assert/strict'
import { checkQuotationStock } from '../src/lib/quotationStockCheck.js'
import { deliveryNoticeMessage, deliveryNoticeRows } from '../src/lib/deliveryNotice.js'

const items = [
  { id: 'a', item_id: 'A', item_name: 'แผง', quantity: 5, unit: 'แผ่น' },
  { id: 'b', item_id: 'B', item_name: 'สายไฟ', quantity: 4, unit: 'ม้วน' },
  { id: 'c', item_id: 'C', item_name: 'ราง', quantity: 2.5, unit: 'เมตร' },
]
const inventory = [
  { id: 'A', item_name: 'แผง', qty_on_hand: 10 },
  { id: 'B', item_name: 'สายไฟ', qty_on_hand: 1 },
  { id: 'C', item_name: 'ราง', qty_on_hand: 0 },
]
const rowsFor = (issued) => deliveryNoticeRows(items, checkQuotationStock(items, inventory, new Map(issued)))

it('splits each line into ready now and still owed', () => {
  assert.deepEqual(rowsFor([]).map((r) => [r.delivered, r.ready, r.short]), [[0, 5, 0], [0, 1, 3], [0, 0, 2.5]])
})

it('goods already issued are not offered again', () => {
  assert.deepEqual(rowsFor([['A', 3], ['B', 4]]).map((r) => [r.delivered, r.ready, r.short]), [[3, 2, 0], [4, 0, 0], [0, 0, 2.5]])
})

it('rows line up with their stock row when a service line sits between them', () => {
  const rows = deliveryNoticeRows(items, [{ status: 'enough', issueQty: 5 }, { status: 'service' }, { status: 'out_of_stock', shortfall: 2.5 }])
  assert.deepEqual(rows.map((r) => [r.name, r.ready, r.short]), [['แผง', 5, 0], ['ราง', 0, 2.5]])
})

it('message names only the rounds that exist', () => {
  const msg = (rows) => deliveryNoticeMessage({ customerName: 'ก', quotationNo: 'QT1', rows })
  assert.match(msg(rowsFor([])), /รอบที่ 1[\s\S]*สายไฟ: จำนวน 1 ม้วน[\s\S]*รอบที่ 2[\s\S]*ราง: ค้างส่ง 2.5 เมตร/)
  assert.doesNotMatch(msg(rowsFor([]).slice(0, 1)), /รอบที่ 2|ค้างส่ง/)
  assert.match(msg(rowsFor([['A', 5]]).slice(0, 1)), /ส่งมอบสินค้าครบทุกรายการแล้ว/)
})
