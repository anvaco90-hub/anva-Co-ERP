import test from 'node:test'
import assert from 'node:assert/strict'
import { buildProjectDocs, filterProjectDocs } from '../src/lib/projectDocs.js'
import { calculateStoreMaterialNetCost } from '../src/lib/projectFinancials.js'
import { stockRowsOf } from '../src/lib/jobCostSheet.js'
import { calcDurationDays, nextProjectCode } from '../src/lib/projects.js'

const docs = buildProjectDocs({
  quotations: [{ id: 'q', quotation_no: 'QT-1', issue_date: '2026-12-01', status: 'sent', customer_name: 'ลูกค้า ก', grand_total: 107 }],
  purchaseOrders: [{ id: 'p', po_no: 'PO-1', order_date: '2026-12-05', status: 'cancelled', total_amount: 50 }],
  purchaseRequisitions: [{ id: 'r', pr_no: 'PR-1', request_date: '2026-12-06', status: 'pending' }],
  stockIssues: [{ id: 'i', issue_no: 'IS-1', issue_date: '2026-12-03', approval_status: 'รออนุมัติ', stock_issue_items: [{ quantity: 2, unit_cost: 10 }] }],
  stockAdjustments: [
    { id: 'a', adj_no: 'ADJ-1', created_at: '2026-12-04T05:00:00Z', qty_before: 1, qty_after: 3, unit_cost: 10 },
    { id: 'b', adj_no: 'ADJ-2', created_at: '2026-12-04T05:00:00Z', qty_before: 3, qty_after: 1, unit_cost: 10 },
  ],
})

test('documents of every department come newest first, and stock-out adjustments are not returns', () => {
  assert.deepEqual(docs.map((d) => d.no), ['PR-1', 'PO-1', 'ADJ-1', 'IS-1', 'QT-1'])
})

test('statuses read in Thai and cancelled documents are red', () => {
  const by = Object.fromEntries(docs.map((d) => [d.no, d]))
  assert.equal(by['QT-1'].status.label, 'ส่งลูกค้าแล้ว')
  assert.deepEqual([by['PO-1'].cancelled, by['PO-1'].status.tone], [true, 'danger'])
  assert.match(by['IS-1'].detail, /ยังไม่นับต้นทุน/)
})

test('store amounts follow project cost: issue adds, return subtracts', () => {
  assert.equal(docs.find((d) => d.no === 'IS-1').amount, 20)
  assert.equal(docs.find((d) => d.no === 'ADJ-1').amount, -20)
})

test('filters by department and text together', () => {
  assert.deepEqual(filterProjectDocs(docs, { group: 'purchasing', search: 'po-' }).map((d) => d.no), ['PO-1'])
  assert.deepEqual(filterProjectDocs(docs, { search: 'ลูกค้า ก' }).map((d) => d.no), ['QT-1'])
})

test('next project code keeps the width and skips used codes', () => {
  assert.equal(nextProjectCode(['PRJ-2026-009', 'PRJ-2026-010']), 'PRJ-2026-011')
  assert.equal(nextProjectCode([]), '')
  assert.equal(nextProjectCode(['งานพิเศษ']), '')
})

test('duration counts both end days and rejects reversed or missing dates', () => {
  assert.equal(calcDurationDays('2026-12-01', '2026-12-31'), 31)
  assert.equal(calcDurationDays('2026-12-31', '2026-12-01'), null)
  assert.equal(calcDurationDays('', '2026-12-01'), null)
})

test('an expense shows its payment status, not the never-changing document status', () => {
  const [paid, hidden, cancelled] = buildProjectDocs({ expenses: [
    { id: '1', expense_no: 'A', expense_date: '2026-03-03', status: 'รอดำเนินการ', is_legacy: false, pay_status: 'ชำระเงินแล้ว' },
    { id: '2', expense_no: 'B', expense_date: '2026-03-02', status: 'รอดำเนินการ', is_legacy: false },
    { id: '3', expense_no: 'C', expense_date: '2026-03-01', status: 'ยกเลิก', is_legacy: false },
  ] })
  assert.equal(paid.status.label, 'ชำระเงินแล้ว')
  assert.equal(hidden.status.label, 'บันทึกแล้ว')
  assert.equal(cancelled.cancelled, true)
})

test('goods without a cost stay at 0 in every project report, whatever the item costs now', () => {
  const issue = { id: 'i', issue_no: 'IS-0', issue_date: '2026-12-03', approval_status: 'อนุมัติแล้ว', stock_issue_items: [{ item_id: 'x', quantity: 3, unit_cost: 0, inventory_items: { avg_unit_cost: 50 } }] }
  assert.equal(calculateStoreMaterialNetCost([issue]).issuedTotal, 0)
  assert.equal(stockRowsOf([issue], [], new Map())[0].amount, 0)
  assert.equal(buildProjectDocs({ stockIssues: [issue] })[0].amount, 0)
})
