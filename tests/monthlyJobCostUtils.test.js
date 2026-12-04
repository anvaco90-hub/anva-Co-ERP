import test from 'node:test'
import assert from 'node:assert/strict'
import { buildMonthlyJobCostRows, buildMonthlyTrendForProject } from '../src/lib/monthlyJobCostUtils.js'

const sampleData = {
  year: 2026,
  projects: [
    { id: 'p1', project_code: 'PRJ-01', project_name: 'Solar Factory A' },
    { id: 'p2', project_code: 'PRJ-02', project_name: 'Solar Roof B' },
  ],
  salesInvoices: [
    { project_id: 'p1', issue_date: '2026-03-15', total_amount: 100000, status: 'ออกแล้ว' },
    { project_id: 'p1', issue_date: '2026-04-10', total_amount: 50000, status: 'ยกเลิก' },
  ],
  purchaseOrders: [
    { project_id: 'p1', order_date: '2026-03-05', grand_total: 40000, status: 'approved' },
  ],
  expenses: [
    { project_id: 'p1', expense_date: '2026-03-12', total_amount: 10000, po_id: null, status: 'อนุมัติแล้ว' },
    { project_id: 'p1', expense_date: '2026-03-12', total_amount: 40000, po_id: 'po-1', status: 'อนุมัติแล้ว' },
  ],
  stockIssues: [
    {
      project_id: 'p1',
      issue_date: '2026-03-18',
      approval_status: 'อนุมัติแล้ว',
      stock_issue_items: [{ quantity: 2, unit_cost: 5000 }],
    },
    {
      project_id: 'p1',
      issue_date: '2026-03-20',
      approval_status: 'รออนุมัติ',
      stock_issue_items: [{ quantity: 5, unit_cost: 5000 }],
    },
  ],
  stockAdjustments: [
    { source_project_id: 'p1', qty_before: 10, qty_after: 11, unit_cost: 5000, created_at: '2026-03-22T10:00:00Z' },
  ],
  costAllocationLines: [
    { project_id: 'p1', allocated_amount: 3000, cost_allocations: { allocation_date: '2026-03-25' } },
    { project_id: 'p2', allocated_amount: 7000, cost_allocations: { allocation_date: '2026-03-25' } },
  ],
}

test('buildMonthlyJobCostRows computes revenue, PO, non-PO EXP, approved store net, shared allocation, and profit', () => {
  const rows = buildMonthlyJobCostRows({ ...sampleData, month: 3 })
  assert.equal(rows.length, 2)
  const p1 = rows.find((r) => r.project_id === 'p1')
  assert.equal(p1.revenue, 100000)
  assert.equal(p1.poCost, 40000)
  assert.equal(p1.expenseCost, 10000)
  assert.equal(p1.storeNetCost, 5000) // 10000 issued - 5000 returned; unapproved skipped
  assert.equal(p1.allocatedCost, 3000)
  assert.equal(p1.totalCost, 58000)
  assert.equal(p1.grossProfit, 42000)
  assert.equal(p1.marginPct, 42)
})

test('buildMonthlyTrendForProject returns 12 months with exact March values', () => {
  const trend = buildMonthlyTrendForProject({ ...sampleData, projectId: 'p1' })
  assert.equal(trend.length, 12)
  assert.equal(trend[2].month, 3)
  assert.equal(trend[2].totalCost, 58000)
  assert.equal(trend[2].grossProfit, 42000)
  assert.equal(trend[0].totalCost, 0)
})
