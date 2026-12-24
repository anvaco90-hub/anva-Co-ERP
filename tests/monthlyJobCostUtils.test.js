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

// P10 (175): own-PO lots are not costed again; lots used by another project credit the buyer in that month
test('lot usage: own PO lots skipped, other project use credited to the buyer', () => {
  const rows = buildMonthlyJobCostRows({
    year: 2026,
    month: 12,
    projects: sampleData.projects,
    purchaseOrders: [{ project_id: 'p1', order_date: '2026-12-01', grand_total: 1000, status: 'approved', purchase_order_items: [{ item_id: 'X' }] }],
    stockIssues: [
      { project_id: 'p1', issue_date: '2026-12-02', approval_status: 'อนุมัติแล้ว', stock_issue_items: [{ id: 'l1', item_id: 'X', quantity: 3, unit_cost: 100 }] },
      { project_id: 'p2', issue_date: '2026-12-03', approval_status: 'อนุมัติแล้ว', stock_issue_items: [{ id: 'l2', item_id: 'X', quantity: 2, unit_cost: 100 }] },
    ],
    lotUsage: [
      { issue_item_id: 'l1', qty: 2, lot_unit_cost: 90, lot_type: 'receipt', source_project_id: 'p1', stock_issues: { project_id: 'p1', issue_date: '2026-12-02', approval_status: 'อนุมัติแล้ว' } },
      { issue_item_id: 'l1', qty: 1, lot_unit_cost: 80, lot_type: 'receipt', source_project_id: null, stock_issues: { project_id: 'p1', issue_date: '2026-12-02', approval_status: 'อนุมัติแล้ว' } },
      { issue_item_id: 'l2', qty: 2, lot_unit_cost: 90, lot_type: 'receipt', source_project_id: 'p1', stock_issues: { project_id: 'p2', issue_date: '2026-12-03', approval_status: 'อนุมัติแล้ว' } },
    ],
  })
  const p1 = rows.find((r) => r.project_id === 'p1')
  const p2 = rows.find((r) => r.project_id === 'p2')
  assert.equal(p1.storeIssued, 100) // only the 1 unit from the central lot
  assert.equal(p1.storeTransferredOut, 180) // 2 x 90 used by p2
  assert.equal(p1.storeNetCost, -80)
  assert.equal(p1.totalCost, 920)
  assert.equal(p2.storeIssued, 200)
})

// P7 (177): approved direct stock-in journals of a project add to its purchase cost in their month
test('direct stock-in journals add to the project purchase cost', () => {
  const rows = buildMonthlyJobCostRows({
    year: 2026,
    month: 12,
    projects: sampleData.projects,
    stockIns: [
      { project_id: 'p1', entry_date: '2026-12-05', accounting_status: 'อนุมัติแล้ว', journal_entry_lines: [{ debit: 700 }, { debit: 0 }] },
      { project_id: 'p1', entry_date: '2026-11-05', accounting_status: 'อนุมัติแล้ว', journal_entry_lines: [{ debit: 50 }] },
      { project_id: 'p1', entry_date: '2026-12-06', accounting_status: 'รอดำเนินการ', journal_entry_lines: [{ debit: 80 }] },
    ],
  })
  const p1 = rows.find((r) => r.project_id === 'p1')
  assert.equal(p1.poCost, 700)
  assert.equal(p1.totalCost, 700)
})

test('credit notes reduce revenue in the month they are issued; cancelled ones do not', () => {
  const data = {
    ...sampleData,
    purchaseOrders: [],
    expenses: [],
    stockIssues: [],
    stockAdjustments: [],
    creditNotes: [
      { project_id: 'p1', invoice_id: 'bl1', issue_date: '2026-03-20', total_amount: 1070, status: 'ออกแล้ว' },
      { project_id: 'p1', invoice_id: 'bl1', issue_date: '2026-03-21', total_amount: 500, status: 'ยกเลิก' },
      { project_id: 'p1', invoice_id: 'bl1', issue_date: '2026-05-02', total_amount: 2000, status: 'ออกแล้ว' },
      // not linked to any sale: nothing counted to take it off
      { project_id: 'p1', invoice_id: null, issue_date: '2026-03-22', total_amount: 300, status: 'ออกแล้ว' },
    ],
  }
  assert.equal(buildMonthlyJobCostRows({ ...data, month: 3 })[0].revenue, 98930)
  // a month with only a credit note still has a row, with negative revenue
  assert.equal(buildMonthlyJobCostRows({ ...data, month: 5 })[0]?.revenue, -2000)

  const trend = buildMonthlyTrendForProject({ ...data, projectId: 'p1' })
  assert.equal(trend[2].revenue, 98930)
  assert.equal(trend[4].grossProfit, -2000)
  // the 12 months add up to the whole year
  assert.equal(trend.reduce((s, m) => s + m.revenue, 0), buildMonthlyJobCostRows(data)[0].revenue)
})

test('a cash sale (receipt without a BL) is revenue in its month, less its credit note', () => {
  const rows = (month) => buildMonthlyJobCostRows({
    year: 2026,
    month,
    projects: sampleData.projects,
    salesInvoices: [{ project_id: 'p1', issue_date: '2026-03-15', total_amount: 100000, status: 'เก็บเงินแล้ว' }],
    taxReceipts: [
      { project_id: 'p1', billing_id: null, issue_date: '2026-03-16', total_amount: 10700, status: 'ออกแล้ว' },
      { project_id: 'p1', billing_id: null, issue_date: '2026-03-17', total_amount: 900, status: 'ยกเลิก' },
      // the receipt of a BL: that revenue is already counted from the BL
      { project_id: 'p1', billing_id: 'bl1', issue_date: '2026-03-18', total_amount: 100000, status: 'ออกแล้ว' },
    ],
    creditNotes: [{ project_id: 'p1', invoice_id: null, tax_receipt_id: 'iv1', issue_date: '2026-04-02', total_amount: 1070, status: 'ออกแล้ว' }],
  })
  assert.equal(rows(3)[0].revenue, 110700)
  assert.equal(rows(4)[0].revenue, -1070)
  assert.equal(rows('ALL')[0].revenue, 109630)
})
