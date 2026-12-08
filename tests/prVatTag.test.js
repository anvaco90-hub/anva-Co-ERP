import { test } from 'node:test'
import assert from 'node:assert/strict'
import { splitPrNotes, joinPrNotes, PR_VAT_TAG, buildPurchaseItemsFromQuotation, repriceAutoItems, poTaxTypeFromPr } from '../src/lib/purchasingPricing.js'

test('the VAT tag is held apart from the notes the user edits', () => {
  const saved = joinPrNotes('ด่วน', true)
  assert.equal(saved, `ด่วน\n${PR_VAT_TAG}`)
  assert.deepEqual(splitPrNotes(saved), { notes: 'ด่วน', vatIncluded: true })
})

test('clearing the notes keeps the flag, unticking removes the tag, and saving twice adds one tag', () => {
  assert.equal(joinPrNotes('', true), PR_VAT_TAG)
  assert.equal(joinPrNotes(joinPrNotes('ด่วน', true), true), `ด่วน\n${PR_VAT_TAG}`)
  assert.equal(joinPrNotes(joinPrNotes('ด่วน', true), false), 'ด่วน')
  assert.deepEqual(splitPrNotes(null), { notes: '', vatIncluded: false })
})

test('a tag followed by other tags on the same line is still found', () => {
  assert.deepEqual(splitPrNotes(`${PR_VAT_TAG} [ลูกค้า: ก]`), { notes: '[ลูกค้า: ก]', vatIncluded: true })
})

test('quotation prices synced with VAT are not taxed a second time, and unticking returns the pre-VAT price', () => {
  const [row] = buildPurchaseItemsFromQuotation({
    quotationItems: [{ item_name: 'ก', quantity: 1, unit_price: 100 }],
    mode: 'selling_ref',
  })
  // PRForm's with_vat sync overrides the price with the gross selling price
  const items = [{ ...row, price: '107' }]
  assert.equal(repriceAutoItems(items, true), items)
  assert.equal(repriceAutoItems(items, false)[0].price, '100')
})

test('picking an untagged PR keeps a VAT-exempt PO exempt', () => {
  assert.equal(poTaxTypeFromPr(false, 'vat_exempt'), 'vat_exempt')
  assert.equal(poTaxTypeFromPr(false, 'vat_included'), 'vat_excluded')
  assert.equal(poTaxTypeFromPr(true, 'vat_exempt'), 'vat_included')
})
