import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { calculateDocumentPricing, inferLineProfit } from '../src/lib/tax.js'

describe('per-line quotation profit', () => {
  it('prices each line from its own % or Baht profit, others follow the document markup', () => {
    const p = calculateDocumentPricing({
      items: [
        { quantity: 2, base_cost: 100 },
        { quantity: 2, base_cost: 100, profit_type: 'percent', profit_value: '25' },
        { quantity: 2, base_cost: 100, profit_type: 'amount', profit_value: '33.33' },
        { quantity: 1, base_cost: 100, profit_type: 'percent', profit_value: '' },
        { quantity: 1, base_cost: 100, profit_type: 'amount', profit_value: '-5' },
      ],
      markupPercent: 10,
      discountMode: 'whole_bill',
      headerDiscountType: 'percent',
      headerDiscountValue: 10,
    })
    assert.deepEqual(p.lineRows.map((r) => r.unitSellingPrice), [110, 125, 133.33, 100, 100])
    assert.equal(p.subtotal, 936.66)
    assert.equal(p.discountAmount, 93.67)
    assert.equal(p.markupAmount, 136.66)
  })

  it('reopens a saved line at exactly the stored price', () => {
    for (const [cost, price] of [[100, 110], [100, 125], [99.99, 133.33], [10.01, 11.51], [0, 500], [3, 3.01], [7654.32, 9999]]) {
      const line = { quantity: 1, base_cost: cost, ...inferLineProfit(cost, price, 10) }
      assert.equal(calculateDocumentPricing({ items: [line], markupPercent: 10 }).lineRows[0].unitSellingPrice, price)
    }
    assert.deepEqual(inferLineProfit(100, 110, 10), {})
    assert.deepEqual(inferLineProfit(100, 125, 10), { profit_type: 'percent', profit_value: '25' })
    assert.deepEqual(inferLineProfit(99.99, 133.33, 10), { profit_type: 'amount', profit_value: '33.34' })
  })
})
