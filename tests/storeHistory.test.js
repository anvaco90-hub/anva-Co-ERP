process.env.TZ = 'Asia/Bangkok'
import test from 'node:test'
import assert from 'node:assert/strict'
import { adjustmentRecord, filterHistory, historyPlace, historyPlaceKind, historyStatus, historyTotals, issueRecord, loanRecords } from '../src/lib/storeHistory.js'
import { loanView } from '../src/lib/stockLoans.js'

test('issueRecord: totals the lines and keeps the approval status', () => {
  const r = issueRecord({
    id: 7, issue_no: 'ISS-1', approval_status: 'รออนุมัติ', issue_target: 'office', target_location: 'บัญชี',
    stock_issue_items: [
      { quantity: '2', unit_cost: '10.5', inventory_items: { id: 'a', item_name: 'สาย' } },
      { quantity: 3, unit_cost: null, inventory_items: null },
    ],
  })
  assert.equal(r.totalAmount, 21)
  assert.equal(r.approvalStatus, 'รออนุมัติ')
  assert.equal(r.targetType, 'office')
  assert.deepEqual(r.items.map((i) => [i.name, i.quantity]), [['สาย', 2], ['พัสดุ', 3]])
})

test('issueRecord: old rows without a target or status read them from the notes and default to approved', () => {
  const r = issueRecord({ id: 1, notes: 'งานขายหน้าร้าน' })
  assert.equal(r.targetType, 'customer')
  assert.equal(r.approvalStatus, 'อนุมัติแล้ว')
  assert.deepEqual(r.items, [])
})

const day = (date) => ({ mode: 'day', date })
const issue = (over) => issueRecord({ id: 1, issue_no: 'ISS-1', created_at: '2026-12-29T18:00:00Z', stock_issue_items: [{ quantity: 2, unit_cost: 50, inventory_items: { item_name: 'สาย' } }], ...over })
const loan = (over) => loanView({
  id: 'L', loan_no: 'LN-1', direction: 'out', party_name: 'ช่างเอ', loan_date: '2026-12-30', created_at: '2026-12-30T03:00:00Z', project_id: 'p1',
  projects: { project_code: 'P1', project_name: 'บ้าน' },
  stock_loan_items: [{ id: 'a', quantity: 5, inventory_items: { item_name: 'สว่าน' } }, { id: 'b', quantity: 1, inventory_items: { item_name: 'บันได' } }],
  stock_loan_returns: [], ...over,
}, '2026-12-30')

test('history is filtered by the Thai day the row shows, not the UTC day', () => {
  // 18:00 UTC on the 29th is 01:00 on the 30th in Thailand
  const rows = [issue(), adjustmentRecord({ id: 2, qty_before: 5, qty_after: 3, created_at: '2026-12-29T18:00:00Z' })]
  assert.equal(filterHistory(rows, { date: day('2026-12-30') }).length, 2)
  assert.equal(filterHistory(rows, { date: day('2026-12-29') }).length, 0)
  assert.equal(filterHistory(rows, { date: { mode: 'month', month: 12, year: 2026 } }).length, 2)
})

test('items of one loan action share a row; a loan never changes the value totals', () => {
  const rows = loanRecords([loan()])
  assert.equal(rows.length, 1)
  assert.deepEqual(rows[0].items.map((i) => i.name), ['สว่าน', 'บันได'])
  assert.equal(historyPlace(rows[0]), 'ช่างเอ · P1 บ้าน')
  assert.deepEqual(historyTotals([issue(), ...rows]), { issue: 100, return: 0, adjust: 0 })
})

test('rejected and cancelled documents are marked and left out of the totals', () => {
  const off = ['ไม่อนุมัติ', 'ยกเลิก'].map((approval_status) => issue({ approval_status }))
  assert.deepEqual(off.map(historyStatus), ['rejected', 'cancelled'])
  assert.equal(historyTotals(off).issue, 0)
  assert.equal(historyStatus(loanRecords([loan({ cancelled_at: '2026-12-30' })])[0]), 'cancelled')
})

test('the place type for the print filter: a loan has none, no project means ส่วนกลาง', () => {
  assert.deepEqual([issue({ issue_target: 'office' }), issue(), ...loanRecords([loan()])].map(historyPlaceKind), ['office', 'central', null])
})

test('kind, project and search narrow the list; the newest comes first', () => {
  const rows = [issue({ approval_status: 'รออนุมัติ' }), ...loanRecords([loan()]), adjustmentRecord({ id: 3, adj_no: 'ADJ-3', qty_before: 1, qty_after: 4, unit_cost: 10, created_at: '2026-12-01T03:00:00Z' })]
  const codes = (o) => filterHistory(rows, o).map((r) => r.code)
  assert.deepEqual(codes({}), ['LN-1', 'ISS-1', 'ADJ-3'])
  assert.deepEqual(codes({ kind: 'pending' }), ['ISS-1'])
  assert.deepEqual(codes({ kind: 'back' }).sort(), [...codes({ kind: 'return' }), ...codes({ kind: 'adjust' })].sort())
  assert.deepEqual(codes({ kind: 'return' }), ['ADJ-3'])
  assert.deepEqual(codes({ projectId: 'p1' }), ['LN-1'])
  assert.deepEqual(codes({ search: 'บันได' }), ['LN-1'])
  assert.deepEqual(codes({ sort: 'amount_desc' })[0], 'ISS-1')
})
