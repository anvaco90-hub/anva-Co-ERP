import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { filterPoFiling, filingTotals, poBeforeVat } from '../src/lib/poTaxFiling.js'

const pos = [
  { id: 1, status: 'อนุมัติ', vat_amount: 70, tax_type: 'vat_excluded', total_amount: 1000, tax_filing_month: null },
  { id: 2, status: 'อนุมัติ', vat_amount: 7, tax_type: 'vat_excluded', total_amount: 100, tax_filing_month: '2026-01' },
  { id: 3, status: 'อนุมัติ', vat_amount: 14, tax_type: 'vat_excluded', total_amount: 200, tax_filing_month: '2026-02' },
  { id: 4, status: 'ยกเลิก', vat_amount: 70, tax_type: 'vat_excluded', total_amount: 1000 },
  { id: 5, status: 'อนุมัติ', vat_amount: 0, tax_type: 'vat_excluded', total_amount: 500 },
]

describe('poTaxFiling', () => {
  it('base before VAT comes from total/VAT, not from the unwritten subtotal column', () => {
    assert.equal(poBeforeVat({ tax_type: 'vat_included', total_amount: 3322.35, vat_amount: 217.35 }), 3105)
    assert.equal(poBeforeVat({ tax_type: 'vat_excluded', total_amount: 1000, vat_amount: 70 }), 1000)
  })
  it('only VAT, non-cancelled POs; split by filed state and month', () => {
    assert.deepEqual(filterPoFiling(pos, { view: 'unfiled' }).map((p) => p.id), [1])
    assert.deepEqual(filterPoFiling(pos, { view: 'filed' }).map((p) => p.id), [2, 3])
    assert.deepEqual(filterPoFiling(pos, { view: 'filed', month: '2026-02' }).map((p) => p.id), [3])
    assert.deepEqual(filterPoFiling(pos, { view: 'all' }).map((p) => p.id), [1, 2, 3])
  })
  it('totals', () => {
    assert.deepEqual(filingTotals(filterPoFiling(pos, { view: 'filed' })), { count: 2, subtotal: 300, vat: 21 })
  })
})
