import { readFileSync } from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  calcDueDateFromCredit,
  detectWhtFormType,
  calcExpenseLineTotal,
  computeExpenseTotals,
  applyDocVatOverride,
  expenseStatusOptionsFor, expenseStatusAction, parseBillCsv,
  computeExpensesAccountingSummary,
  deriveExpenseRow,
  buildExpensesAccountingCsvRows,
  pickExpenseAccounts,
  resolveExpenseAccount,
} from '../src/lib/expenseFormUtils.js'
import { computeDashboardPaymentMetrics } from '../src/lib/dashboardUtils.js'
import { isExpensePendingApproval } from '../src/lib/expenseDashboardUtils.js'

test('calcDueDateFromCredit adds credit days accurately', () => {
  assert.equal(calcDueDateFromCredit('2026-12-01', 30), '2026-12-31')
  assert.equal(calcDueDateFromCredit('2026-12-15', 0), '2026-12-15')
})

test('detectWhtFormType identifies ภ.ง.ด.53 vs ภ.ง.ด.3', () => {
  assert.equal(detectWhtFormType('บริษัท เอ็นจิเนียริ่ง จำกัด'), 'ภ.ง.ด.53')
  assert.equal(detectWhtFormType('หจก. สยามซัพพลาย'), 'ภ.ง.ด.53')
  assert.equal(detectWhtFormType('นายสมชาย ใจดี'), 'ภ.ง.ด.3')
})

test('computeExpenseTotals handles exclude_vat, include_vat, no_vat, and pre-VAT WHT', () => {
  const items = [
    { quantity: 2, unit_price: 5000, discount_pct: 10 }, // 9,000
    { quantity: 1, unit_price: 1000, discount_pct: 0 }, // 1,000
  ]
  assert.equal(calcExpenseLineTotal(items[0]), 9000)

  const ex = computeExpenseTotals({
    items,
    priceType: 'exclude_vat',
    vatEnabled: true,
    vatRate: 7,
    whtEnabled: true,
    whtRate: 3,
  })
  assert.equal(ex.subtotal, 10000)
  assert.equal(ex.vatAmount, 700)
  assert.equal(ex.totalAmount, 10700)
  assert.equal(ex.whtAmount, 300) // 3% of pre-VAT 10,000
  assert.equal(ex.netPayable, 10400)

  const inc = computeExpenseTotals({
    items: [{ quantity: 1, unit_price: 10700, discount_pct: 0 }],
    priceType: 'include_vat',
    vatEnabled: true,
    vatRate: 7,
    whtEnabled: true,
    whtRate: 3,
  })
  assert.equal(inc.subtotal, 10000)
  assert.equal(inc.vatAmount, 700)
  assert.equal(inc.totalAmount, 10700)
  assert.equal(inc.whtAmount, 300)

  const noVat = computeExpenseTotals({
    items,
    priceType: 'no_vat',
    vatEnabled: true,
    vatRate: 7,
  })
  assert.equal(noVat.subtotal, 10000)
  assert.equal(noVat.vatAmount, 0)
  assert.equal(noVat.totalAmount, 10000)
})

test('computeExpensesAccountingSummary aggregates VAT, WHT, cost types, sources, and excludes cancelled', () => {
  const rows = [
    {
      id: '1',
      expense_no: 'EXP-01',
      subtotal: 10000,
      vat_amount: 700,
      wht_amount: 300,
      wht_form: 'WHT_53',
      total_amount: 10700,
      status: 'จ่ายเงินแล้ว',
      accounting_status: 'อนุมัติแล้ว',
      project_id: 'p1',
      company_bank_account: '1110-02',
    },
    {
      id: '2',
      expense_no: 'EXP-02',
      subtotal: 5000,
      vat_amount: 0,
      wht_amount: 150,
      wht_form: 'WHT_3',
      total_amount: 5000,
      status: 'รอคืนเงินสำรองจ่าย',
      accounting_status: 'รอดำเนินการ',
      payment_source: 'advance_payment',
      is_asset: false,
    },
    {
      id: '3',
      expense_no: 'EXP-03',
      total_amount: 9999,
      status: 'ยกเลิก',
    },
  ]
  const sum = computeExpensesAccountingSummary(rows)
  assert.equal(sum.activeCount, 2)
  assert.equal(sum.cancelledCount, 1)
  assert.equal(sum.subtotalTotal, 15000)
  assert.equal(sum.vatTotal, 700)
  assert.equal(sum.whtTotal, 450)
  assert.equal(sum.wht53Total, 300)
  assert.equal(sum.wht3Total, 150)
  assert.equal(sum.paidTotal, 10400)
  assert.equal(sum.pendingReimburseTotal, 5000)
  assert.equal(sum.projectTotal, 10700)
  assert.equal(sum.opexTotal, 5000)
  assert.equal(sum.glApprovedCount, 1)
  assert.equal(sum.glPendingCount, 1)

  const csv = buildExpensesAccountingCsvRows(rows)
  assert.equal(csv.length, 3)
  assert.equal(csv[0]['ภาษีซื้อVAT'], 700)
})

test('status menu of an RPC doc only offers what the RPCs can do', () => {
  const values = (row, payStatus) => expenseStatusOptionsFor(row, payStatus).filter((o) => !o.hint).map((o) => o.value)
  const all = ['รอชำระเงิน', 'รอคืนเงินสำรองจ่าย', 'จ่ายเงินแล้ว', 'ยกเลิก']
  const rpc = { is_legacy: false, journal_entry_id: 'j1', status: 'รอดำเนินการ' }
  assert.deepEqual(values({ is_legacy: true, status: 'รอชำระเงิน' }), []) // old-style docs are view-only
  assert.deepEqual(values({ is_legacy: false, status: 'รอดำเนินการ' }), []) // no journal, no PO
  assert.deepEqual(values(rpc, 'รอชำระเงิน'), all)
  assert.deepEqual(values(rpc, 'ชำระเงินแล้ว'), all.filter((v) => v !== 'รอคืนเงินสำรองจ่าย'))
  assert.deepEqual(values({ ...rpc, reimbursement_status: 'คืนเงินแล้ว' }, 'ชำระเงินแล้ว'), all)
  const po = { is_legacy: false, po_id: 'p1', status: 'รอดำเนินการ' }
  assert.deepEqual(values(po, 'รอชำระเงิน'), ['รอชำระเงิน', 'ยกเลิก'])
  assert.deepEqual(values(po, 'ชำระเงินแล้ว'), ['ยกเลิก'])

  const act = (row, payStatus, target) => expenseStatusAction(row, payStatus, target)
  const owed = { ...rpc, reimbursement_status: 'รอคืนเงินสำรองจ่าย' }
  assert.equal(act(rpc, 'รอชำระเงิน', 'จ่ายเงินแล้ว'), 'pay')
  assert.equal(act(rpc, 'รอชำระเงิน', 'รอคืนเงินสำรองจ่าย'), 'advance')
  assert.equal(act(owed, 'ชำระเงินแล้ว', 'จ่ายเงินแล้ว'), 'reimburse')
  assert.equal(act({ ...rpc, reimbursement_status: 'คืนเงินแล้ว' }, 'ชำระเงินแล้ว', 'รอคืนเงินสำรองจ่าย'), 'revert')
  assert.equal(act(rpc, 'รอชำระเงิน', 'รอชำระเงิน'), 'label')
  assert.equal(act(rpc, 'ชำระบางส่วน', 'รอชำระเงิน'), 'revert')
  assert.equal(act(rpc, 'รอชำระเงิน', 'ยกเลิก'), 'cancel')
  assert.equal(act(rpc, 'ชำระเงินแล้ว', 'ยกเลิก'), 'revert')
  assert.equal(act(po, 'ชำระเงินแล้ว', 'ยกเลิก'), 'cancel')
  // a "waiting for payment" label must not hide that the bill was paid
  assert.equal(deriveExpenseRow({ ...rpc, status: 'รอชำระเงิน' }, { payStatus: 'ชำระเงินแล้ว' }).status, 'จ่ายเงินแล้ว')
})

test('asset purchase posts through the expense RPCs, never a direct insert', () => {
  const src = readFileSync(new URL('../src/pages/accounting/AssetPurchaseExpenseModal.jsx', import.meta.url), 'utf8')
  assert.match(src, /await createExpense\(/)
  assert.match(src, /<PayExpenseModal/)
  const pay = readFileSync(new URL('../src/components/expenses/PayExpenseModal.jsx', import.meta.url), 'utf8')
  assert.match(pay, /await payExpense\(/)
  assert.doesNotMatch(src, /is_legacy: true|insertWithFallback\('expenses'/)
})

test('parseBillCsv builds createExpense arguments and rejects bad rows instead of guessing', () => {
  const rows = parseBillCsv([
    'วันที่,รายละเอียด,รหัสบัญชี,ยอดก่อนVAT,VAT,เลขใบกำกับภาษี',
    '2026-12-03,ค่าวัสดุ,5110-01,2500,7,IV-001',
    '2026-12-04,ค่าน้ำ,,100.50,0',
    '2026-02-30,วันไม่มีจริง,5110-01,100,0',
    '2026-12-03,ยอดผิด,5110-01,abc,0',
    '2026-12-03,ไม่มีใบกำกับ,5110-01,100,7',
    '2026-12-03,VAT แปลก,5110-01,100,3',
    '2026-12-03,มีลูกน้ำ,5110-01,2,500,7,IV-002',
  ].join('\n'))

  assert.equal(rows.length, 7)
  assert.deepEqual(rows[0].header, {
    expense_date: '2026-12-03', due_date: '2026-12-03', description: 'ค่าวัสดุ',
    tax_type: 'vat_excluded', vat_rate: 7, vendor_tax_invoice_no: 'IV-001',
  })
  assert.deepEqual(rows[0].items, [{ item_name: 'ค่าวัสดุ', quantity: 1, unit_price: 2500, account_code: '5110-01' }])
  assert.equal(rows[1].header.tax_type, 'vat_exempt')
  assert.equal(rows[1].header.vat_rate, 0)
  assert.equal(rows[1].items[0].account_code, '')
  for (const bad of rows.slice(2)) assert.ok(bad.error, bad.line)
})

// same rule as expense_vat_override (096): a typed VAT keeps the typed prices; the other side absorbs the satang
test('computeExpenseTotals VAT override keeps sub + vat = total', () => {
  const items = [{ quantity: 1, unit_price: 1070, discount_pct: 0 }]
  const inc = computeExpenseTotals({ items, priceType: 'include_vat', vatOverride: '70.05', whtEnabled: true, whtRate: 3 })
  assert.deepEqual([inc.subtotal, inc.vatAmount, inc.totalAmount, inc.whtAmount], [999.95, 70.05, 1070, 30])
  const exc = computeExpenseTotals({ items, priceType: 'exclude_vat', vatOverride: '74.95' })
  assert.deepEqual([exc.subtotal, exc.vatAmount, exc.totalAmount], [1070, 74.95, 1144.95])
})

test('applyDocVatOverride (ExpenseFormPage) matches the RPC split', () => {
  const auto = { gross: 1070, subtotal: 1000, vat_amount: 70, total_amount: 1070, wht_amount: 30, net: 1040 }
  const inc = applyDocVatOverride(auto, '70.05', 'vat_included', 3)
  assert.deepEqual([inc.subtotal, inc.vat_amount, inc.total_amount, inc.wht_amount, inc.net], [999.95, 70.05, 1070, 30, 1040])
  const exc = applyDocVatOverride(auto, 70.05, 'vat_excluded', 3)
  assert.deepEqual([exc.subtotal, exc.total_amount, exc.wht_amount], [1000, 1070.05, 30])
})

test('deriveExpenseRow: RPC doc takes paid state, bank, vendor and slip from real sources', () => {
  const row = { id: 'e1', is_legacy: false, status: 'รอดำเนินการ', total_amount: 1070, wht_amount: 30, vendor_id: 'v1', company_bank_account: '1110-02' }
  const payments = [
    { document_type: 'EXP', amount_paid: 500, company_bank_account: '1110-03' },
    { document_type: 'EXP', amount_paid: 999, company_bank_account: '1110-02', status: 'cancelled' },
    { document_type: 'AP', payment_stage: 'advance_reimburse', amount_paid: 100, slip_keys: ['slip.pdf'] },
  ]
  const d = deriveExpenseRow(row, { payStatus: 'ชำระบางส่วน', payments, vendors: [{ legacyVendorId: 'v1', vendor_name: 'ร้าน A' }] })
  // installments: some paid shows the view's partial label (display only, never saved)
  assert.equal(d.status, 'ชำระบางส่วน')
  assert.equal(deriveExpenseRow({ ...row, status: 'รอชำระเงิน' }, { payStatus: 'ชำระบางส่วน' }).status, 'ชำระบางส่วน')
  // the payable is booked on create, so an unpaid EXP waits for payment whatever word is stored
  assert.equal(deriveExpenseRow(row, { payStatus: 'รอชำระเงิน' }).status, 'รอชำระเงิน')
  // a failed read must not claim that a bill is unpaid
  assert.equal(deriveExpenseRow(row, {}).status, 'รอดำเนินการ')
  assert.equal(d.vendors.vendor_name, 'ร้าน A')
  assert.deepEqual(d.bankPaid, { '1110-03': 500 })
  assert.equal(d.cashPaid, 500)
  assert.equal(d.fundingLabel, 'โอน: SCB')
  assert.equal(d.reimbursement_slip_url, 'slip.pdf')
  assert.equal(deriveExpenseRow(row, { payStatus: 'ชำระเงินแล้ว' }).status, 'จ่ายเงินแล้ว')
  assert.equal(deriveExpenseRow(row, {}).fundingLabel, 'ยังไม่จ่าย')

  const s = computeExpensesAccountingSummary([d], { e1: 'ชำระบางส่วน' })
  assert.equal(s.paidTotal, 500)
  assert.equal(s.pendingApTotal, 540)
  assert.equal(s.scbTotal, 500)
  assert.equal(s.kbankTotal, 0)
})

test('RPC docs: approved journal is neither "paid" nor "waiting approval"; vendor kept when unmatched', () => {
  const approved = { is_legacy: false, status: 'รอดำเนินการ', accounting_status: 'อนุมัติแล้ว', total_amount: 100 }
  assert.equal(computeDashboardPaymentMetrics({ expenses: [approved] }).expensesPaidAmount, 0)
  assert.equal(computeDashboardPaymentMetrics({ expenses: [{ ...approved, status: 'จ่ายเงินแล้ว' }] }).expensesPaidAmount, 100)
  assert.equal(isExpensePendingApproval(approved), false)
  assert.equal(isExpensePendingApproval({ ...approved, accounting_status: 'รอดำเนินการ' }), true)
  assert.equal(deriveExpenseRow({ ...approved, vendors: { vendor_name: 'เดิม' } }).vendors.vendor_name, 'เดิม')
})

test('expense accounts come from the live chart; a missing category account falls back to 5270-01', () => {
  const row = (account_code, account_category, extra = {}) => ({ account_code, account_name_th: account_code, account_category, is_active: true, ...extra })
  const accounts = pickExpenseAccounts([
    row('1110-01', 'Asset'),
    row('1510-01', 'Asset'),
    row('1590-01', 'Asset'),
    row('2110-01', 'Liability'),
    row('5110-01', null, { account_type: 'expense' }),
    row('5270-01', 'Expense'),
    row('5280-01', 'Expense', { is_active: false }),
  ])
  assert.deepEqual(accounts.map((a) => a.code), ['1510-01', '5110-01', '5270-01'])
  assert.equal(resolveExpenseAccount('5110-01', accounts), '5110-01')
  assert.equal(resolveExpenseAccount('5230-01', accounts), '5270-01')
  assert.equal(resolveExpenseAccount('5230-01', []), '5230-01') // chart not loaded yet
})

test('waiting reimbursement counts what the employee paid, not the document total', () => {
  const base = { id: 'e1', is_legacy: false, status: 'รอดำเนินการ', reimbursement_status: 'รอคืนเงินสำรองจ่าย', total_amount: 1070, wht_amount: 30 }
  const pay = (amount_paid, payment_method) => ({ document_type: 'EXP', amount_paid, payment_method })

  const full = deriveExpenseRow(base, { payStatus: 'ชำระเงินแล้ว', payments: [pay(1040, 'employee_advance')] })
  const a = computeExpensesAccountingSummary([full], { e1: 'ชำระเงินแล้ว' })
  assert.deepEqual([a.pendingReimburseTotal, a.paidTotal, a.pendingApTotal, a.advanceTotal], [1040, 0, 0, 1040])

  const mixed = deriveExpenseRow(base, { payStatus: 'ชำระบางส่วน', payments: [{ ...pay(300, 'transfer'), company_bank_account: '1110-02' }, pay(200, 'employee_advance')] })
  const b = computeExpensesAccountingSummary([{ ...mixed, payment_source: 'advance_payment' }], { e1: 'ชำระบางส่วน' })
  assert.deepEqual([b.pendingReimburseTotal, b.paidTotal, b.pendingApTotal], [200, 300, 540])
  assert.deepEqual([b.advanceTotal, b.kbankTotal], [200, 300])
})
