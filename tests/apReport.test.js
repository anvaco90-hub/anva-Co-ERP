import test from 'node:test'
import assert from 'node:assert/strict'
import { groupAp, apTotals } from '../src/lib/apReport.js'

const v = (id, name) => ({ vendor_id: id, vendors: { vendor_name: name } })
const list = [
  { id: 1, ...v('a', 'A'), purchase_orders: { id: 'p1', po_no: 'PO1' }, total_debt: 100, paid_amount: 40, remaining_amount: 60, due_date: '2026-01-01' },
  { id: 2, ...v('a', 'A'), purchase_orders: { id: 'p1', po_no: 'PO1' }, total_debt: 50, paid_amount: 0, remaining_amount: 50, due_date: '2026-12-31' },
  { id: 3, ...v('b', 'B'), purchase_orders: { id: 'p2', po_no: 'PO2' }, total_debt: 30, paid_amount: 30, remaining_amount: 0 },
  { id: 4, ...v('a', 'A'), total_debt: 999, status: 'cancelled' },
]

test('groups by PO, skips cancelled, flags overdue', () => {
  const g = groupAp(list, { by: 'po', asOf: '2026-06-01' })
  assert.equal(g.length, 2)
  assert.deepEqual([g[0].label, g[0].count, g[0].total, g[0].paid, g[0].remaining, g[0].overdue], ['PO1', 2, 150, 40, 110, 60])
})

test('groups by vendor and totals', () => {
  const g = groupAp(list, { by: 'vendor' })
  assert.deepEqual(g.map((x) => [x.label, x.remaining]), [['A', 110], ['B', 0]])
  assert.deepEqual(apTotals(g), { total: 180, paid: 70, remaining: 110, overdue: 0 })
})

test('po view carries the PO status so unreceived POs can be labelled', () => {
  const g = groupAp([{ id: 9, ...v('a', 'A'), purchase_orders: { id: 'p9', po_no: 'PO9', status: 'open' }, total_debt: 10, paid_amount: 0, remaining_amount: 10 }], { by: 'po' })
  assert.equal(g[0].poStatus, 'open')
})
