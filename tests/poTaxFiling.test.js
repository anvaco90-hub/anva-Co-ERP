import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { buildFilingRows, filterFiling, filingTotals, poBeforeVat, repeatLabel } from '../src/lib/poTaxFiling.js'

const pos = [
  { id: 1, po_no: 'PO2026-0001', order_date: '2026-01-05', status: 'อนุมัติ', vat_amount: 70, tax_type: 'vat_excluded', total_amount: 1000, tax_filing_month: null },
  { id: 2, po_no: 'PO2026-0002', order_date: '2026-01-04', status: 'อนุมัติ', vat_amount: 7, tax_type: 'vat_excluded', total_amount: 100, tax_filing_month: '2026-01' },
  { id: 3, po_no: 'PO2026-0003', order_date: '2026-01-03', status: 'อนุมัติ', vat_amount: 14, tax_type: 'vat_excluded', total_amount: 200, tax_filing_month: '2026-02' },
  { id: 4, po_no: 'PO2026-0004', order_date: '2026-01-02', status: 'ยกเลิก', vat_amount: 70, tax_type: 'vat_excluded', total_amount: 1000 },
  { id: 5, po_no: 'PO2026-0005', order_date: '2026-01-01', status: 'อนุมัติ', vat_amount: 0, tax_type: 'vat_excluded', total_amount: 500 },
]
const exp = (over) => ({ id: 'e1', expense_no: 'EXP1', expense_date: '2026-02-01', status: 'รอชำระเงิน', vat_amount: 35, subtotal: 500, ...over })
const keys = (rows) => rows.map((r) => r.key)

describe('poTaxFiling', () => {
  it('base before VAT comes from total/VAT, not from the unwritten subtotal column', () => {
    assert.equal(poBeforeVat({ tax_type: 'vat_included', total_amount: 3322.35, vat_amount: 217.35 }), 3105)
    assert.equal(poBeforeVat({ tax_type: 'vat_excluded', total_amount: 1000, vat_amount: 70 }), 1000)
  })

  it('leaves out cancelled, zero-VAT and PO-linked documents', () => {
    const rows = buildFilingRows({
      pos,
      expenses: [exp(), exp({ id: 'linked', po_id: 1 }), exp({ id: 'gone', status: 'ยกเลิก' }), exp({ id: 'novat', vat_amount: 0 })],
    })
    assert.deepEqual(keys(rows), ['EXP:e1', 'PO:1', 'PO:2', 'PO:3'])
  })

  it('filters by state, month and kind, and totals both kinds', () => {
    const rows = buildFilingRows({ pos, expenses: [exp(), exp({ id: 'e2', tax_filing_month: '2026-02' })] })
    assert.deepEqual(keys(filterFiling(rows, { view: 'unfiled' })), ['EXP:e1', 'PO:1'])
    assert.deepEqual(keys(filterFiling(rows, { view: 'filed', month: '2026-02' })), ['EXP:e2', 'PO:3'])
    assert.deepEqual(keys(filterFiling(rows, { view: 'all', kind: 'PO' })), ['PO:1', 'PO:2', 'PO:3'])
    assert.deepEqual(keys(filterFiling(rows, { view: 'unfiled', kind: 'EXP' })), ['EXP:e1'])
    assert.deepEqual(filingTotals(filterFiling(rows, { view: 'filed', month: '2026-02' })), { count: 2, subtotal: 700, vat: 49 })
  })

  it('takes the vendor from the register, then from the contact', () => {
    const [a, b, c] = buildFilingRows({
      vendors: [{ id: 'v1', vendor_name: 'ร้าน ก', tax_id: '111' }],
      expenses: [
        exp({ id: 'a', expense_date: '2026-02-03', vendor_id: 'v1' }),
        exp({ id: 'b', expense_date: '2026-02-02', contacts: { company_name: 'ร้าน ข', tax_id: '222' } }),
        exp({ id: 'c' }),
      ],
    })
    assert.deepEqual([a.vendor, a.taxId, b.vendor, b.taxId, c.vendor], ['ร้าน ก', '111', 'ร้าน ข', '222', ''])
  })
})

describe('possible repeat of a PO', () => {
  const po = (over) => ({ ...pos[0], ...over })
  const repeats = (poOver, expOver) =>
    buildFilingRows({ pos: [].concat(poOver).map(po), expenses: [exp(expOver)] }).find((r) => r.kind === 'EXP').repeats.map((r) => r.no)

  it('reference holds the whole PO number', () => {
    assert.deepEqual(repeats({}, { reference_no: 'บิลของ po2026-0001 งวด 1' }), ['PO2026-0001'])
    assert.deepEqual(repeats({}, { reference_no: 'PO2026-0001 1/2' }), ['PO2026-0001'])
    assert.deepEqual(repeats({}, { reference_no: 'PO 2026-0001' }), ['PO2026-0001'])
    assert.deepEqual(repeats({}, { reference_no: 'PO2026-00012' }), [])
    assert.deepEqual(repeats({}, { reference_no: null }), [])
  })
  it('same tax invoice number, unless the vendors are different', () => {
    assert.deepEqual(repeats({ vendor_tax_invoice_no: 'INV 01' }, { vendor_tax_invoice_no: 'inv01' }), ['PO2026-0001'])
    assert.deepEqual(repeats({ vendor_tax_invoice_no: 'INV01', vendor_id: 'a' }, { vendor_tax_invoice_no: 'INV01', vendor_id: 'b' }), [])
    assert.deepEqual(repeats({ vendor_tax_invoice_no: '-' }, { vendor_tax_invoice_no: '-' }), [])
  })
  it('same vendor and same VAT', () => {
    assert.deepEqual(repeats({ vendor_id: 'a' }, { vendor_id: 'a', vat_amount: 70 }), ['PO2026-0001'])
    assert.deepEqual(repeats({ vendor_id: 'a' }, { vendor_id: 'a', vat_amount: 70.01 }), [])
    assert.deepEqual(repeats({ vendor_id: 'a' }, { vendor_id: 'b', vat_amount: 70 }), [])
    assert.deepEqual(repeats({ custom_vendor_name: 'ร้าน ก' }, { contacts: { company_name: 'ร้าน  ก' }, vat_amount: 70 }), ['PO2026-0001'])
    assert.deepEqual(repeats({ custom_vendor_name: '-' }, { contacts: { company_name: '-' }, vat_amount: 70 }), [])
    assert.deepEqual(repeats({}, { vat_amount: 70 }), [], 'two unknown vendors are not the same vendor')
  })
  it('the warning says when the PO is already filed', () => {
    assert.equal(repeatLabel({ no: 'PO-1', month: '2026-12' }), 'PO-1 (ยื่นแล้ว 2026-12)')
    assert.equal(repeatLabel({ no: 'PO-1', month: null }), 'PO-1')
  })
  it('names every matching PO, filed ones too, but not a cancelled one', () => {
    const three = [
      { id: 1, po_no: 'PO-1', tax_filing_month: '2025-12' }, { id: 2, po_no: 'PO-2' }, { id: 3, po_no: 'PO-3', status: 'cancelled' },
    ].map((p) => ({ ...p, vendor_id: 'a' }))
    assert.deepEqual(repeats(three, { vendor_id: 'a', vat_amount: 70 }).sort(), ['PO-1', 'PO-2'])
  })
})
