import test from 'node:test'
import assert from 'node:assert/strict'
import { buildMonthlyJobCostRows, buildMonthlyTrendForProject } from '../src/lib/monthlyJobCostUtils.js'
import { buildJobCostSheet } from '../src/lib/jobCostSheet.js'
import { dashboardCostRows } from '../src/lib/dashboardUtils.js'

const project = { id: 'p1', project_code: 'P1', project_name: 'A' }
const fleet = [{ project_id: 'p1', id: 'f', amount: 1070, vat_claim: true, transaction_date: '2026-03-02' }]
const laborLines = [
  { project_id: 'p1', id: 'l', amount: 500, end_date: '2026-03-03', sheet_status: 'จ่ายแล้ว' },
  { project_id: 'p1', id: 'l2', amount: 999, end_date: '2026-03-03', sheet_status: 'ร่าง' },
]
const retentionPayments = [{ project_id: 'p1', id: 'r', amount: 300, pay_date: '2026-04-01' }]
const payrollEntries = [
  { project_id: 'p1', id: 'e', gross_pay: 2000, ssf_employer: 100, pay_date: '2026-03-25', status: 'paid' },
  { project_id: 'p1', id: 'e2', gross_pay: 7777, pay_date: '2026-03-25', status: 'cancelled' },
]
const purchaseOrders = [{ project_id: 'p1', id: 'po', order_date: '2026-03-05', subtotal: 1000, vat_amount: 70, grand_total: 1070, status: 'approved' }]
const expenses = [{ project_id: 'p1', id: 'x', expense_date: '2026-03-06', subtotal: 200, vat_amount: 14, total_amount: 214, status: 'อนุมัติแล้ว' }]
const salesInvoices = [{ project_id: 'p1', issue_date: '2026-03-07', subtotal: 10000, vat_amount: 700, total_amount: 10700, status: 'ออกแล้ว' }]
const officeByProject = new Map([['p1', { months: { '2026-03': 40, '2026-04': 60 } }]])
const data = { year: 2026, projects: [project], purchaseOrders, expenses, salesInvoices, fleet, laborLines, retentionPayments, payrollEntries, officeByProject }

test('a month counts fleet, paid daily labour, retention payments, paid payroll and office shares, all before VAT', () => {
  const [r] = buildMonthlyJobCostRows({ ...data, month: 3 })
  assert.equal(r.revenue, 10000)
  assert.equal(r.poCost, 1000)
  assert.equal(r.expenseCost, 200)
  assert.equal(r.laborCost, 1000 + 500 + 2100)
  assert.equal(r.officeCost, 40)
  assert.equal(r.totalCost, 1000 + 200 + 3600 + 40)
})

test('the twelve months add up to the project summary sheet', () => {
  const sheet = buildJobCostSheet({ project, pos: purchaseOrders, expenses, fleet, laborLines, retentionPayments, payrollEntries, officeAllocated: 100 })
  const trend = buildMonthlyTrendForProject({ ...data, projectId: 'p1' })
  assert.equal(trend.reduce((s, m) => s + m.totalCost, 0), sheet.totalCost)
})

test('the dashboard counts the same site costs and direct stock-ins, each on its own date', () => {
  const stockIns = [
    { entry_date: '2026-03-09', accounting_status: 'อนุมัติแล้ว', journal_entry_lines: [{ debit: 80 }, { debit: 0 }] },
    { entry_date: '2026-03-09', accounting_status: 'ยกเลิก', journal_entry_lines: [{ debit: 999 }] },
  ]
  const rows = dashboardCostRows({ expenses, purchaseOrders, fleet, laborLines, retentionPayments, payrollEntries, stockIns })
  assert.equal(rows.reduce((s, r) => s + r.amount, 0), 200 + 1000 + 1000 + 500 + 300 + 2100 + 80)
  assert.ok(rows.every((r) => r.date))
})
