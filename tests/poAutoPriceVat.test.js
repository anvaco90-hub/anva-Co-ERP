import { test } from 'node:test'
import assert from 'node:assert/strict'
import { repriceAutoItems, buildPurchaseItemsFromQuotation, priceAfterPick } from '../src/lib/purchasingPricing.js'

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
    inventoryItems: [{ id: 'i1', item_name: 'สายไฟ', last_unit_cost: 280.37, avg_unit_cost: 300 }],
  })
  assert.equal(row.autoCost, 280.37)
})

test('picking a catalog item keeps a typed price and replaces only an auto-filled one', () => {
  assert.deepEqual(priceAfterPick({ price: '5046.73' }, 100), { price: '5046.73', autoCost: undefined })
  assert.deepEqual(priceAfterPick({ price: '' }, 100), { price: '100', autoCost: 100 })
  assert.deepEqual(priceAfterPick({ price: '280.37', autoCost: 280.37 }, 100), { price: '100', autoCost: 100 })
  assert.deepEqual(priceAfterPick({ price: '301', autoCost: 280.37 }, 100), { price: '301', autoCost: undefined })
  assert.deepEqual(priceAfterPick({ price: '' }, 0), { price: '', autoCost: undefined })
  // the next item has no price: the suggested price of the item before it must not stay
  assert.deepEqual(priceAfterPick({ price: '150', autoCost: 150 }, 0), { price: '', autoCost: undefined })
})

test('a fractional quotation quantity is kept when building PR/PO lines', () => {
  const rows = buildPurchaseItemsFromQuotation({
    quotationItems: [
      { item_name: 'สายไฟ', quantity: 0.5, unit_price: 100 },
      { item_name: 'ท่อ', quantity: 0, unit_price: 100 },
    ],
  })
  assert.equal(rows[0].quantity, '0.5')
  assert.equal(rows[1].quantity, '1')
})

test('BOQ unit cost divides the total by a fractional BOQ quantity instead of 1', () => {
  const [row] = buildPurchaseItemsFromQuotation({
    quotationItems: [{ item_name: 'ท่อ', quantity: 1, unit_price: 500 }],
    boqItems: [{ item_name: 'ท่อ', quantity: 0.5, total_material_cost: 100 }],
  })
  assert.equal(row.price, '200')
})
