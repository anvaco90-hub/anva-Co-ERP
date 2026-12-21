import test from 'node:test'
import assert from 'node:assert/strict'
import { returnableQty } from '../src/lib/returnableQty.js'

const issue = (project_id, qty, approval_status = 'อนุมัติแล้ว', item_id = 'i1') => ({
  project_id,
  approval_status,
  stock_issue_items: [{ item_id, quantity: qty }],
})

test('issued 5, nothing returned -> 5', () => {
  assert.equal(returnableQty({ issues: [issue('p', 5)], projectId: 'p', itemId: 'i1' }), 5)
})

test('earlier return is netted out; scrap (decrease) ignored', () => {
  const adjustments = [
    { source_project_id: 'p', item_id: 'i1', qty_before: 0, qty_after: 2 },
    { source_project_id: 'p', item_id: 'i1', qty_before: 5, qty_after: 4 },
  ]
  assert.equal(returnableQty({ issues: [issue('p', 5)], adjustments, projectId: 'p', itemId: 'i1' }), 3)
})

test('rejected, pending, other project and other item do not count', () => {
  const issues = [
    issue('p', 9, 'ไม่อนุมัติ'),
    issue('p', 9, 'รออนุมัติ'),
    issue('q', 9),
    issue('p', 9, 'อนุมัติแล้ว', 'i2'),
  ]
  assert.equal(returnableQty({ issues, projectId: 'p', itemId: 'i1' }), 0)
})

test('legacy issue with null approval_status counts as approved; never negative', () => {
  assert.equal(returnableQty({ issues: [issue('p', 4, null)], projectId: 'p', itemId: 'i1' }), 4)
  const adj = [{ source_project_id: 'p', item_id: 'i1', qty_before: 0, qty_after: 9 }]
  assert.equal(returnableQty({ issues: [issue('p', 4)], adjustments: adj, projectId: 'p', itemId: 'i1' }), 0)
})
