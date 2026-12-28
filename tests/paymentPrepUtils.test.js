import { readFileSync } from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { generatePayDocNo, computePayBatchTotals, computePayFormSummary, buildBankTransferCsvRows, expensePayRow, buildPayLine, vendorBankFields, discardUnpaidPreparation, payeeConflict, openPrepByExpense, fetchOpenPreps, prepWhtFormWarning } from '../src/lib/paymentPrepUtils.js'

test('generatePayDocNo follows PAYYYYYMMXXXX format', () => {
  const no = generatePayDocNo('2026-12-03')
  assert.match(no, /^PAY202612\d{4}$/)
})

test('computePayBatchTotals sums gross, wht, and net accurately', () => {
  const res = computePayBatchTotals([
    { gross_amount: 10700, wht_amount: 300 },
    { gross_amount: 5000, wht_amount: 0 },
  ])
  assert.equal(res.totalGross, 15700)
  assert.equal(res.totalWht, 300)
  assert.equal(res.netAmount, 15400)
})

test('buildBankTransferCsvRows formats bank transfer export rows', () => {
  const rows = buildBankTransferCsvRows(
    { pay_no: 'PAY2026121001', pay_date: '2026-12-03', bank_name: 'KBANK', bank_account_no: '123-4-56789-0' },
    [{ vendor_name: 'บริษัท เอ จำกัด', description: 'ค่าอุปกรณ์', gross_amount: 10000, wht_amount: 300, net_amount: 9700 }]
  )
  assert.equal(rows.length, 1)
  assert.equal(rows[0].เลขที่ใบเตรียมจ่าย, 'PAY2026121001')
  assert.equal(rows[0].ยอดโอนสุทธิ, 9700)
})

test('computePayFormSummary calculates subtotal, discount, and optional WHT accurately', () => {
  const res = computePayFormSummary({
    items: [
      { quantity: 2, unit_price: 5000 },
      { quantity: 1, unit_price: 2000 },
    ],
    discountMode: 'percent',
    discountValue: 10,
    enableWht: true,
    whtRate: 3,
  })
  assert.equal(res.subtotal, 12000)
  assert.equal(res.discountAmount, 1200)
  assert.equal(res.afterDiscount, 10800)
  assert.equal(res.whtAmount, 324)
  assert.equal(res.netPayable, 10476)
})

test('EXP import takes the outstanding amount and the EXP own WHT, direct rows take the form WHT', () => {
  // 10,000 + VAT, WHT 3% = 300; 5,350 already settled with 150 WHT
  const exp = { id: 'e1', expense_no: 'EXP1', total_amount: 10700, wht_amount: 300, wht_rate: 3, paid_amount: 5350, remaining_amount: 5350 }
  const line = buildPayLine(expensePayRow(exp, 150), { enableWht: true, whtRate: 5 })
  assert.equal(line.gross_amount, 5350)
  assert.equal(line.wht_amount, 150)
  assert.equal(line.net_amount, 5200)
  assert.equal(line.wht_rate, 3)

  const direct = buildPayLine({ quantity: 1, unit_price: '1000' }, { enableWht: true, whtRate: 5 })
  assert.equal(direct.wht_amount, 50)
  assert.equal(computePayBatchTotals([line, direct]).netAmount, 6150)
})

test('partial payment of an EXP takes WHT pro rata', () => {
  const exp = { id: 'e2', total_amount: 10700, wht_amount: 300, wht_rate: 3, paid_amount: 0, remaining_amount: 10700 }
  const line = buildPayLine({ ...expensePayRow(exp), unit_price: '5350' })
  assert.equal(line.wht_amount, 150)
})

// pay_payment_preparation (072/074) rejects any prep with a discount, so the form must not offer one
test('payment preparation form saves no discount', () => {
  const src = readFileSync(new URL('../src/pages/accounting/PaymentPreparationFormModal.jsx', import.meta.url), 'utf8')
  assert.doesNotMatch(src, /discount_amount|discount_percent|setDiscountValue/)
})

test('vendorBankFields: a vendor without an account clears the previous one', () => {
  assert.deepEqual(vendorBankFields({ name: 'B' }), { bankName: 'KBANK', bankAccountNo: '', bankAccountName: '' })
  assert.deepEqual(vendorBankFields({ name: 'A', bank_name: 'SCB', bank_account_no: '1' }), {
    bankName: 'SCB', bankAccountNo: '1', bankAccountName: 'A',
  })
})

test('discardUnpaidPreparation: true only when a pending row was deleted', async () => {
  const client = (result) => {
    const filters = []
    const q = { delete: () => q, eq: (k, v) => (filters.push([k, v]), q), select: async () => result }
    return { from: () => q, filters }
  }
  const ok = client({ data: [{ id: 'x' }], error: null })
  assert.equal(await discardUnpaidPreparation(ok, 'x'), true)
  assert.deepEqual(ok.filters, [['id', 'x'], ['status', 'รอดำเนินการ']])
  assert.equal(await discardUnpaidPreparation(client({ data: [], error: null }), 'x'), false)
  assert.equal(await discardUnpaidPreparation(client({ data: null, error: new Error('offline') }), 'x'), false)
})

test('payeeConflict: one preparation takes bills of its payee only', () => {
  const a = { resolved_vendor: 'A' }
  assert.equal(payeeConflict([], 'X'), '')
  assert.equal(payeeConflict([a, a], ' A '), '')
  assert.equal(payeeConflict([{ resolved_vendor: 'ผู้ขายทั่วไป' }], 'X'), '')
  assert.match(payeeConflict([a, { resolved_vendor: 'B' }], 'A'), /คนละผู้ขาย/)
  assert.match(payeeConflict([a], 'B'), /เป็นของ A/)
  assert.match(payeeConflict([a], ''), /เป็นของ A/)
})

test('openPrepByExpense maps only bills in unpaid preparations', () => {
  const doc = (pay_no, status, ...ids) => ({ pay_no, status, payment_preparation_items: ids.map((expense_id) => ({ expense_id })) })
  assert.deepEqual(
    openPrepByExpense([doc('P1', 'รอดำเนินการ', 'a', null), doc('P2', 'อนุมัติแล้ว', 'b'), doc('P3', 'โอนจ่ายแล้ว', 'c'), doc('P4', 'ยกเลิก', 'd')]),
    { a: 'P1', b: 'P2' }
  )
})

test('fetchOpenPreps stops the payment when the check cannot be read', async () => {
  const q = { select: () => q, in: () => q, then: (ok) => ok({ data: null, error: { message: 'offline' } }) }
  await assert.rejects(fetchOpenPreps({ from: () => q }, ['a']), /ยังไม่ได้บันทึก/)
  assert.deepEqual(await fetchOpenPreps(null, []), {})
})

test('prepWhtFormWarning names only bills that withhold on another form', () => {
  const bills = [
    { expense_no: 'EXP1', wht_form: 'WHT_53', wht_amount: 30 },
    { expense_no: 'EXP2', wht_form: 'WHT_3', wht_amount: 15 },
    { expense_no: 'EXP3', wht_form: null, wht_amount: 0 },
  ]
  assert.match(prepWhtFormWarning('WHT_3', bills), /: EXP1 ตั้งไว้เป็น ภ\.ง\.ด\.53 แต่รายการจ่ายตรงเป็น ภ\.ง\.ด\.3$/)
  assert.match(prepWhtFormWarning('WHT_53', bills), /: EXP2 ตั้งไว้เป็น ภ\.ง\.ด\.3 แต่/)
  assert.equal(prepWhtFormWarning('WHT_53', [bills[0], bills[2]]), '')
  assert.equal(prepWhtFormWarning('WHT_3'), '')
})
