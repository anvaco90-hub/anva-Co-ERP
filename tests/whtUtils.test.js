import test from 'node:test'
import assert from 'node:assert/strict'
import { generateWtDocNo, resolveWhtTaxType, computeWhtAmount } from '../src/lib/whtUtils.js'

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
