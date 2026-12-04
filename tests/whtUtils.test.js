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
