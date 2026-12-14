import test from 'node:test'
import assert from 'node:assert/strict'
import {
  generateWtDocNo,
  resolveWhtTaxType,
  computeWhtAmount,
  computeWhtLineItem,
  computeWhtDocumentSummary,
} from '../src/lib/whtUtils.js'

test('generateWtDocNo follows WTYYYYMMXXXX format', () => {
  const no = generateWtDocNo('2026-12-03')
  assert.match(no, /^WT202612\d{4}$/)
})

test('resolveWhtTaxType maps juristic to WHT_53 and natural person to WHT_3', () => {
  assert.equal(resolveWhtTaxType('บริษัท อันวา โซลาร์ จำกัด'), 'WHT_53')
  assert.equal(resolveWhtTaxType('นายวิชัย ช่างไฟ'), 'WHT_3')
})

test('computeWhtAmount computes pre-VAT WHT accurately', () => {
  assert.equal(computeWhtAmount(10000, 3), 300)
  assert.equal(computeWhtAmount(25000, 1), 250)
  assert.equal(computeWhtAmount(15000, 5), 750)
})

test('computeWhtLineItem & computeWhtDocumentSummary handle exclude, include, and none VAT modes', () => {
  const inc = computeWhtLineItem({ amount: 10700, whtRate: 3, vatType: 'include' })
  assert.equal(inc.baseAmount, 10000)
  assert.equal(inc.vatAmount, 700)
  assert.equal(inc.whtLineAmount, 300)

  const summary = computeWhtDocumentSummary([
    { amount: 10000, whtRate: 3, vatType: 'exclude' }, // taxable 10,000 + vat 700 - wht 300
    { amount: 5000, whtRate: 1, vatType: 'none' },     // exempt 5,000 + vat 0 - wht 50
  ])
  assert.equal(summary.exemptTotal, 5000)
  assert.equal(summary.taxableTotal, 10000)
  assert.equal(summary.preVatTotal, 15000)
  assert.equal(summary.vatTotal, 700)
  assert.equal(summary.grandTotal, 15700)
  assert.equal(summary.whtTotal, 350)
  assert.equal(summary.netPayable, 15350)
})

test('applyIncomeSpec fills "(กรุณาระบุ)" with user text, keeps other labels', async () => {
  const { applyIncomeSpec, needsIncomeSpec, WHT_INCOME_TYPES } = await import('../src/lib/whtUtils.js')
  assert.equal(applyIncomeSpec('6. อื่นๆ (กรุณาระบุ)', 'ค่าซ่อมเครื่อง'), '6. อื่นๆ (ค่าซ่อมเครื่อง)')
  assert.equal(applyIncomeSpec('6. อื่นๆ (กรุณาระบุ)', '  '), '6. อื่นๆ (กรุณาระบุ)')
  assert.equal(applyIncomeSpec('ค่าบริการ / ค่าจ้างทำของ', 'x'), 'ค่าบริการ / ค่าจ้างทำของ')
  assert.equal(needsIncomeSpec('4. (ข)(2.5) อื่นๆ (กรุณาระบุ)'), true)
  // 50 ทวิ items 1-6 are all present
  for (const n of ['1.', '2.', '3.', '4. (ก)', '5.', '6.']) assert.ok(WHT_INCOME_TYPES.some((t) => t.label.startsWith(n)), n)
})

test('matchesWhtFilingFilter: pending / filed / filed-date range', async () => {
  const { matchesWhtFilingFilter, isWhtFiled } = await import('../src/lib/whtUtils.js')
  const pending = { status: 'รอยื่นภาษี' }
  const cancelled = { status: 'ยกเลิก' }
  const filed = { status: 'ยื่นภาษีแล้ว', filed_at: '2026-12-07T09:00:00+07:00' }
  assert.equal(isWhtFiled(filed), true)
  assert.equal(matchesWhtFilingFilter(pending, 'PENDING'), true)
  assert.equal(matchesWhtFilingFilter(cancelled, 'PENDING'), false)
  assert.equal(matchesWhtFilingFilter(filed, 'PENDING'), false)
  assert.equal(matchesWhtFilingFilter(filed, 'FILED'), true)
  assert.equal(matchesWhtFilingFilter(pending, 'ALL'), true)
  assert.equal(matchesWhtFilingFilter(filed, 'FILED', { filedFrom: '2026-12-01', filedTo: '2026-12-07' }), true)
  assert.equal(matchesWhtFilingFilter(filed, 'FILED', { filedFrom: '2026-12-08' }), false)
  assert.equal(matchesWhtFilingFilter(pending, 'ALL', { filedFrom: '2026-12-01' }), false)
})

test('buildWhtTaxRows: one row per line with its own rate, base and tax; empty lines skipped', async () => {
  const { buildWhtTaxRows, computeWhtDocumentSummary } = await import('../src/lib/whtUtils.js')
  const items = [
    { income_type: 'ค่าบริการ', wht_rate: 3, amount: 1000, vat_type: 'exclude' },
    { income_type: 'ค่าอื่น', wht_rate: 3, amount: '', vat_type: 'exclude' },
    { income_type: 'ค่าเช่า', wht_rate: 5, amount: 2140, vat_type: 'include' },
  ]
  const rows = buildWhtTaxRows({ document_no: 'WT1', tax_type: 'WHT_53' }, items, computeWhtDocumentSummary(items).lineResults)
  assert.deepEqual(rows.map((r) => [r.document_no, r.income_type, r.wht_rate, r.base_amount, r.vat_amount, r.wht_amount]), [
    ['WT1', 'ค่าบริการ', 3, 1000, 70, 30],
    ['WT1', 'ค่าเช่า', 5, 2000, 140, 100],
  ])
})

test('the filed date filter uses the Thai calendar day, not the UTC one', async () => {
  const { matchesWhtFilingFilter } = await import('../src/lib/whtUtils.js')
  const row = { status: 'ยื่นภาษีแล้ว', filed_at: '2026-12-14T18:30:00+00:00' }
  assert.equal(matchesWhtFilingFilter(row, 'ALL', { filedFrom: '2026-12-15', filedTo: '2026-12-15' }), true)
})
