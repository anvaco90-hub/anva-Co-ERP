import test from 'node:test'
import assert from 'node:assert/strict'
import * as utils from '../src/lib/dashboardUtils.js'

const sum = (rows) => rows.reduce((s, r) => s + r.amount, 0)
const project = { project_name: 'A', project_code: 'PRJ-A' }

test('dashboard revenue: BL and cash sales less credit notes, before VAT, without opening balances', () => {
  const rows = utils.dashboardRevenueRows({
    invoices: [
      { id: 'b1', issue_date: '2026-03-01', subtotal: 1000, total_amount: 1070, status: 'เก็บเงินแล้ว', project_id: 'p', projects: project },
      { id: 'b2', issue_date: '2026-03-02', subtotal: 500, total_amount: 535, status: 'ยกเลิก' },
      { id: 'b3', issue_date: '2026-01-01', subtotal: 9000, total_amount: 9000, status: 'รอเก็บเงิน', is_opening_balance: true },
    ],
    cashSales: [
      { id: 'r1', issue_date: '2026-03-03', subtotal: 100, total_amount: 107, status: 'ออกแล้ว' },
      { id: 'r2', issue_date: '2026-03-03', subtotal: 100, total_amount: 107, status: 'ยกเลิก' },
    ],
    creditNotes: [
      { id: 'c1', invoice_id: 'b1', issue_date: '2026-04-01', subtotal: 200, total_amount: 214, status: 'ออกแล้ว' },
      { id: 'c2', tax_receipt_id: 'r1', issue_date: '2026-04-02', subtotal: 10, total_amount: 10.7, status: 'ออกแล้ว' },
      { id: 'c3', invoice_id: 'b1', issue_date: '2026-04-03', subtotal: 50, total_amount: 53.5, status: 'ยกเลิก' },
    ],
  })
  assert.equal(sum(rows), 890)
  // each row keeps its own date, so a credit note falls in the month it is issued
  assert.equal(sum(rows.filter((r) => r.date.startsWith('2026-04'))), -210)
  // a credit note is grouped with the project of the sale it corrects
  assert.equal(sum(rows.filter((r) => r.projectName === 'A')), 800)
  assert.equal(rows.filter((r) => r.isSale).length, 2)
})

test('dashboard cost: expenses without a PO plus live POs before VAT, no double count', () => {
  const rows = utils.dashboardCostRows({
    expenses: [
      { id: 'e1', expense_date: '2026-03-01', subtotal: 100, total_amount: 107, status: 'จ่ายเงินแล้ว' },
      { id: 'e2', expense_date: '2026-03-01', subtotal: 1000, total_amount: 1070, status: 'จ่ายเงินแล้ว', po_id: 'po1' },
      { id: 'e3', expense_date: '2026-03-01', subtotal: 5, total_amount: 5, status: 'ยกเลิก' },
    ],
    purchaseOrders: [
      // as POForm saves them: subtotal stays 0, and total_amount is before VAT when VAT is added on top
      { id: 'po1', order_date: '2026-02-01', subtotal: 0, vat_amount: 70, total_amount: 1000, grand_total: 1070, status: 'received' },
      { id: 'po2', order_date: '2026-02-01', subtotal: 300, total_amount: 321, status: 'cancelled' },
    ],
  })
  assert.equal(sum(rows), 1100)
  assert.deepEqual(rows.map((r) => r.date), ['2026-03-01', '2026-02-01'])
})

test('cancelled payments are not money paid out', () => {
  const m = utils.computeDashboardPaymentMetrics({
    paymentTx: [
      { document_type: 'EXP', amount_paid: 100, payment_method: 'โอนเงิน', status: 'active' },
      { document_type: 'EXP', amount_paid: 107, payment_method: 'โอนเงิน', status: 'cancelled' },
      { document_type: 'PO', amount_paid: 50, payment_method: 'เงินสด', status: null },
    ],
  })
  assert.equal(m.totalPaymentsExecuted, 150)
})
