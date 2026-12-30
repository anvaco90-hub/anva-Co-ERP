import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  computeExpenseDashboardData,
  isExpensePaid,
  isExpensePending,
} from '../src/lib/expenseDashboardUtils.js'

describe('Expense Dashboard Aggregation Helpers (src/lib/expenseDashboardUtils.js)', () => {
  const sampleExpenses = [
    {
      id: 'e1',
      expense_no: 'EXP-01',
      expense_date: '2026-12-01',
      due_date: '2026-12-05',
      expense_category: 'วัตถุดิบ',
      description: 'ซื้อสายไฟ',
      subtotal: 10000,
      vat_amount: 700,
      wht_amount: 300,
      total_amount: 10700,
      status: 'รอดำเนินการ',
      accounting_status: 'รอดำเนินการ',
      vendor_tax_invoice_no: '',
      project_id: 'p1',
      projects: { project_name: 'โครงการ A' },
    },
    {
      id: 'e2',
      expense_no: 'EXP-02',
      expense_date: '2026-12-02',
      due_date: '2026-11-28',
      expense_category: 'ค่าน้ำมัน',
      description: 'เติมน้ำมันรถหน้างาน',
      subtotal: 2000,
      vat_amount: 140,
      wht_amount: 0,
      total_amount: 2140,
      status: 'รอคืนเงินสำรองจ่าย',
      reimbursement_status: 'รอคืนเงินสำรองจ่าย',
      advance_payer_name: 'สมชาย',
      vendor_tax_invoice_no: 'TX-002',
      project_id: null,
    },
    {
      id: 'e3',
      expense_no: 'EXP-03',
      expense_date: '2026-11-15',
      expense_category: 'เครื่องจักร/อุปกรณ์',
      description: 'ซื้อสว่านไฟฟ้า',
      subtotal: 5000,
      vat_amount: 350,
      wht_amount: 0,
      total_amount: 5350,
      is_asset: true,
      status: 'จ่ายเงินแล้ว',
      accounting_status: 'อนุมัติแล้ว',
      vendor_tax_invoice_no: 'TX-003',
      project_id: null,
    },
    {
      id: 'e4',
      expense_no: 'EXP-CANCEL',
      expense_date: '2026-12-01',
      expense_category: 'วัตถุดิบ',
      subtotal: 99999,
      total_amount: 99999,
      status: 'ยกเลิก',
      project_id: 'p1',
    },
  ]

  const sampleAp = [
    {
      id: 'ap1',
      ap_no: 'AP-01',
      vendor_name: 'บจก. สายไฟไทย',
      due_date: '2026-12-01',
      remaining_amount: 15000,
      status: 'pending',
      project_id: 'p1',
    },
  ]

  it('distinguishes paid vs pending expenses cleanly', () => {
    assert.equal(isExpensePaid(sampleExpenses[2]), true)
    assert.equal(isExpensePaid(sampleExpenses[1]), false)
    assert.equal(isExpensePending(sampleExpenses[0]), true)
    assert.equal(isExpensePending(sampleExpenses[3]), false)
  })

  it('computes KPIs, MoM %, trend, breakdowns, todos, and asset summary accurately', () => {
    const res = computeExpenseDashboardData({
      expenses: sampleExpenses,
      apList: sampleAp,
      taxRecords: [
        { id: 't1', tax_type: 'WHT_53', vat_amount: 450, status: 'รอยื่นภาษี', project_id: 'p1' },
      ],
      referenceDate: new Date('2026-12-03'),
      trendYear: 2026,
    })

    // Accrual excludes cancelled: 10000 + 2000 + 5000 = 17000
    assert.equal(res.totalAccrualExpense, 17000)
    assert.equal(res.expenseCount, 3)

    // MoM: Dec (10000+2000=12000) vs Nov (5000) -> +140%
    assert.equal(res.thisMonthAccrual, 12000)
    assert.equal(res.prevMonthAccrual, 5000)
    assert.equal(res.momChangePct, 140)

    // Cash vs Unpaid
    assert.equal(res.paidExpensesTotal, 5350)
    assert.equal(res.unpaidExpTotal, 12840) // 10700 + 2140
    assert.equal(res.unpaidApTotal, 15000)
    assert.equal(res.totalOutstandingPayables, 27840)

    // WHT from tax_records
    assert.equal(res.whtTotalPayable, 450)
    assert.equal(res.whtCount, 1)

    // Monthly Trend: Nov (idx 10) paid=5350, Dec (idx 11) unpaid=12840
    assert.equal(res.monthlyTrend[10].paid, 5350)
    assert.equal(res.monthlyTrend[11].unpaid, 12840)

    // Category & Project breakdown
    assert.equal(res.byCategory.items[0].name, 'วัตถุดิบ')
    assert.equal(res.byCategory.items[0].amount, 10000)
    assert.equal(res.byProject.items.length, 2)

    // Todos: EXP-02 overdue, AP-01 overdue, EXP-01 due soon
    assert.ok(res.todos.some((t) => t.docNo === 'EXP-02' && t.kind === 'overdue'))
    assert.ok(res.todos.some((t) => t.docNo === 'AP-01' && t.kind === 'overdue'))
    assert.ok(res.todos.some((t) => t.docNo === 'EXP-01' && t.kind === 'due_soon'))

    // Assets summary (EXP-03: 5000 bought 2026-11-15, ref 2026-12-03 = 18 days)
    assert.equal(res.assetsSummary.count, 1)
    assert.equal(res.assetsSummary.grossCost, 5000)
    assert.ok(res.assetsSummary.accumulatedDepreciation > 0)
    assert.equal(
      res.assetsSummary.netBookValue,
      Math.round((5000 - res.assetsSummary.accumulatedDepreciation) * 100) / 100
    )
  })

  it('filters by internal (office) scope and falls back to expenses.wht_amount when tax_records is empty', () => {
    const res = computeExpenseDashboardData({
      expenses: sampleExpenses,
      apList: sampleAp,
      taxRecords: [],
      projectFilter: 'p1',
      referenceDate: new Date('2026-12-03'),
    })
    assert.equal(res.expenseCount, 1)
    assert.equal(res.totalAccrualExpense, 10000)
    assert.equal(res.whtTotalPayable, 300)

    const internalRes = computeExpenseDashboardData({
      expenses: sampleExpenses,
      apList: sampleAp,
      taxRecords: [],
      projectFilter: 'internal',
      referenceDate: new Date('2026-12-03'),
    })
    assert.equal(internalRes.expenseCount, 2)
    assert.equal(internalRes.totalAccrualExpense, 7000)
    assert.equal(internalRes.unpaidApTotal, 0)
  })
})

describe('payment reminders on the dashboard', () => {
  it('cheque installment shows 14 days ahead with the installment amount; transfer does not', () => {
    const base = { status: 'รอดำเนินการ', accounting_status: 'อนุมัติแล้ว', total_amount: 1000, expense_date: '2026-01-01', due_date: '2026-03-01' }
    const sched = [{ seq: 1, due_date: '2026-01-20', amount: 400 }, { seq: 2, due_date: '2026-02-20', amount: 600 }]
    const res = computeExpenseDashboardData({
      expenses: [
        { ...base, id: 'a', expense_no: 'EXP-C', pay_reminder: 'cheque', payment_schedule: sched, paid_amount: 0 },
        { ...base, id: 'b', expense_no: 'EXP-T', pay_reminder: 'transfer', payment_schedule: sched, paid_amount: 0 },
      ],
      referenceDate: '2026-01-08',
    })
    const c = res.todos.find((t) => t.docNo === 'EXP-C')
    assert.equal(c.kind, 'due_soon')
    assert.equal(c.amount, 400)
    assert.match(c.subLabel, /งวด 1\/2/)
    assert.ok(!res.todos.some((t) => t.docNo === 'EXP-T' && t.kind === 'due_soon'))
  })
})
