import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { deliveryBalance, deliveryLines } from '../src/lib/deliveryNotes.js'

const items = [{ id: 'a', item_name: 'แผง', quantity: 10 }, { id: 'b', item_name: 'สาย', quantity: 5 }]
const notes = [
  { status: 'ออกแล้ว', items: [{ quotation_item_id: 'a', quantity: 4 }] },
  { status: 'ยกเลิก', items: [{ quotation_item_id: 'a', quantity: 6 }] },
]

describe('deliveryNotes', () => {
  it('remaining ignores cancelled notes', () => {
    const b = deliveryBalance(items, notes)
    assert.deepEqual(b.map((x) => [x.id, x.delivered, x.remaining]), [['a', 4, 6], ['b', 0, 5]])
  })
  it('lines: skips zero, rejects over-delivery, requires one line', () => {
    const b = deliveryBalance(items, notes)
    assert.equal(deliveryLines(b, { a: 6, b: 0 }).lines.length, 1)
    assert.equal(deliveryLines(b, { a: 7 }).errors.length, 1)
    assert.deepEqual(deliveryLines(b, {}).errors, ['ระบุจำนวนที่ส่งอย่างน้อย 1 รายการ'])
  })
})
