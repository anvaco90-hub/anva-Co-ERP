import test from 'node:test'
import assert from 'node:assert/strict'
import {
  calcDueDateFromCredit,
  detectWhtFormType,
  calcExpenseLineTotal,
  computeExpenseTotals,
} from '../src/lib/expenseFormUtils.js'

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
