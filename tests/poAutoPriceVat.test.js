import { test } from 'node:test'
import assert from 'node:assert/strict'
import { repriceAutoItems, buildPurchaseItemsFromQuotation } from '../src/lib/purchasingPricing.js'

const picked = [{ price: '280.37', autoCost: 280.37 }]

test('auto-filled stock cost gets VAT added on a VAT-included PO, and removed again', () => {
  const incl = repriceAutoItems(picked, true)
  assert.equal(incl[0].price, '300')
  assert.equal(repriceAutoItems(incl, false)[0].price, '280.37')
})

test('a typed price is never repriced, and nothing to do returns the same array', () => {
  const typed = [{ price: '300' }, { price: '500', autoCost: 280.37 }]
  assert.equal(repriceAutoItems(typed, true), typed)
  assert.equal(repriceAutoItems(picked, false), picked)
})

test('prices prefilled from a quotation are marked as auto cost', () => {
  const [row] = buildPurchaseItemsFromQuotation({
    quotationItems: [{ item_name: 'สายไฟ', quantity: 1, unit_price: 500 }],
    inventoryItems: [{ id: 'i1', item_name: 'สายไฟ', avg_unit_cost: 280.37 }],
  })
  assert.equal(row.autoCost, 280.37)
})
