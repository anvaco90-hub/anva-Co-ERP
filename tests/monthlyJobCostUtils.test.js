import test from 'node:test'
import assert from 'node:assert/strict'
import { buildMonthlyJobCostRows, buildMonthlyTrendForProject } from '../src/lib/monthlyJobCostUtils.js'
import { buildJobCostSheet } from '../src/lib/jobCostSheet.js'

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
}

test('buildMonthlyJobCostRows computes revenue, PO, non-PO EXP, approved store net, and profit', () => {
  const rows = buildMonthlyJobCostRows({ ...sampleData, month: 3 })
  assert.equal(rows.length, 1)
  const p1 = rows.find((r) => r.project_id === 'p1')
  assert.equal(p1.revenue, 100000)
  assert.equal(p1.poCost, 40000)
  assert.equal(p1.expenseCost, 10000)
  assert.equal(p1.storeNetCost, 5000) // 10000 issued - 5000 returned; unapproved skipped
  assert.equal(p1.totalCost, 55000)
  assert.equal(p1.grossProfit, 45000)
  assert.equal(p1.marginPct, 45)
})

test('buildMonthlyTrendForProject returns 12 months with exact March values', () => {
  const trend = buildMonthlyTrendForProject({ ...sampleData, projectId: 'p1' })
  assert.equal(trend.length, 12)
  assert.equal(trend[2].month, 3)
  assert.equal(trend[2].totalCost, 55000)
  assert.equal(trend[2].grossProfit, 45000)
  assert.equal(trend[0].totalCost, 0)
})

test('stock bought on the project PO is not counted again, across months', () => {
  const rows = buildMonthlyJobCostRows({
    year: 2026,
    month: 3,
    projects: sampleData.projects,
    purchaseOrders: [
      { project_id: 'p1', order_date: '2026-02-01', grand_total: 500, status: 'approved', purchase_order_items: [{ item_id: 'A' }] },
      { project_id: 'p1', order_date: '2026-02-01', grand_total: 500, status: 'cancelled', purchase_order_items: [{ item_id: 'B' }] },
    ],
    stockIssues: [{ project_id: 'p1', issue_date: '2026-03-02', stock_issue_items: [{ item_id: 'A', quantity: 2, unit_cost: 100 }, { item_id: 'B', quantity: 1, unit_cost: 100 }] }],
    stockAdjustments: [{ source_project_id: 'p1', item_id: 'A', qty_before: 0, qty_after: 1, unit_cost: 100, created_at: '2026-03-03' }],
  })
  assert.equal(rows[0].storeNetCost, 100)
})

test('12 months of store cost add up to the project cost sheet, partial PO quantity and late return included', () => {
  const pos = [{ project_id: 'p1', order_date: '2026-01-05', status: 'open', purchase_order_items: [{ item_id: 'A', quantity: 3 }] }]
  const issues = [
    { id: 'i1', project_id: 'p1', issue_date: '2026-01-10', stock_issue_items: [{ item_id: 'A', quantity: 2, unit_cost: 100 }] },
    { id: 'i2', project_id: 'p1', issue_date: '2026-02-10', stock_issue_items: [{ item_id: 'A', quantity: 5, unit_cost: 100 }] },
  ]
  const adjustments = [{ id: 'r1', source_project_id: 'p1', item_id: 'A', qty_before: 0, qty_after: 1, unit_cost: 100, created_at: '2026-03-01' }]
  const data = { year: 2026, projects: sampleData.projects, purchaseOrders: pos, stockIssues: issues, stockAdjustments: adjustments }
  const trend = buildMonthlyTrendForProject({ ...data, projectId: 'p1' })
  const sheet = buildJobCostSheet({ pos, stockIssues: issues, stockAdjustments: adjustments })
  assert.equal(trend.reduce((s, m) => s + m.storeNetCost, 0), sheet.store.netStoreDelta)
  assert.equal(sheet.store.netStoreDelta, 300) // 7 issued - 1 returned - 3 on the PO
  assert.equal(trend[2].storeNetCost, -100)
})
