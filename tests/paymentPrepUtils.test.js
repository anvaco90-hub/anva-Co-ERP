import test from 'node:test'
import assert from 'node:assert/strict'
import { generatePayDocNo, computePayBatchTotals, computePayFormSummary, buildBankTransferCsvRows } from '../src/lib/paymentPrepUtils.js'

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
