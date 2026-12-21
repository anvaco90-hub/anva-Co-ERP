import test from 'node:test'
import assert from 'node:assert/strict'
import { filterAndSortPendingPos } from '../src/lib/pendingPoFilter.js'

const ymd = (offset) => {
  const d = new Date()
  d.setDate(d.getDate() + offset)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const po = (o) => ({ status: 'open', purchase_order_items: [{ quantity: 10, qty_received: 0 }], ...o })

const A = po({ id: 'A', po_no: 'PO-1', order_date: '2026-12-01', expected_delivery_date: ymd(-2), grand_total: 100, vendors: { vendor_name: 'ข' } })
const B = po({ id: 'B', po_no: 'PO-2', order_date: '2026-12-05', expected_delivery_date: ymd(3), grand_total: 500, purchase_order_items: [{ quantity: 10, qty_received: 4 }], custom_vendor_name: 'ก' })
const C = po({ id: 'C', po_no: 'PO-3', order_date: '2026-12-05', expected_delivery_date: null, total_amount: 300 })
const D = po({ id: 'D', po_no: 'PO-4', order_date: '2026-12-10', expected_delivery_date: ymd(30), grand_total: 50, vendors: { vendor_name: 'ค' } })
const all = [A, B, C, D]
const ids = (r) => r.map((p) => p.id).join('')

test('default sort: newest order_date first, po_no desc on tie', () => {
  assert.equal(ids(filterAndSortPendingPos(all, {})), 'DCBA')
})
test('status filter', () => {
  assert.equal(ids(filterAndSortPendingPos(all, { status: 'partial' })), 'B')
  assert.equal(ids(filterAndSortPendingPos(all, { status: 'waiting' })), 'DCA')
})
test('due filter', () => {
  assert.equal(ids(filterAndSortPendingPos(all, { due: 'overdue' })), 'A')
  assert.equal(ids(filterAndSortPendingPos(all, { due: 'soon' })), 'B')
  assert.equal(ids(filterAndSortPendingPos(all, { due: 'no_date' })), 'C')
})
test('sorts', () => {
  assert.equal(ids(filterAndSortPendingPos(all, { sortBy: 'order_asc' })), 'ACBD') // B/C tie → po_no desc
  assert.equal(ids(filterAndSortPendingPos(all, { sortBy: 'due_asc' })), 'ABDC') // missing date last
  assert.equal(ids(filterAndSortPendingPos(all, { sortBy: 'total_desc' })), 'BCAD') // C uses total_amount
  assert.equal(ids(filterAndSortPendingPos(all, { sortBy: 'vendor_asc' })), 'CBAD') // '' (C) first, then ก ข ค
})
test('input not mutated', () => {
  const copy = [...all]
  filterAndSortPendingPos(all, { sortBy: 'order_asc' })
  assert.deepEqual(all, copy)
})
