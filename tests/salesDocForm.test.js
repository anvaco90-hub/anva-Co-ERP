import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  emptyItem,
  lineTotal,
  computeDocTotals,
  validateSalesDocForm,
  buildDocHeader,
  referenceOptions,
  zeroPriceWarning,
} from '../src/lib/salesDocForm.js'

describe('computeDocTotals', () => {
  it('vat_excluded with WHT', () => {
    assert.deepEqual(
      computeDocTotals({ items: [{ quantity: 2, unit_price: 500, discount_percent: 0 }], taxType: 'vat_excluded', whtRate: 3 }),
      { gross: 1000, subtotal: 1000, vat_amount: 70, total_amount: 1070, wht_amount: 30, net: 1040 }
    )
  })
  it('vat_included with line discount and doc discount', () => {
    const t = computeDocTotals({
      items: [{ quantity: 1, unit_price: 1200, discount_percent: 10 }],
      taxType: 'vat_included',
      discountAmount: 10.5,
    })
    assert.equal(t.gross, 1080)
    assert.equal(t.total_amount, 1069.5)
    assert.equal(t.vat_amount, 69.97)
    assert.equal(t.subtotal, 999.53)
  })
  it('vat_exempt has no VAT', () => {
    const t = computeDocTotals({ items: [{ quantity: 3, unit_price: 100 }], taxType: 'vat_exempt' })
    assert.equal(t.vat_amount, 0)
    assert.equal(t.total_amount, 300)
  })
  it('lineTotal rounds to 2 decimals', () => {
    // price stored as 33.33 (numeric(15,2)), so the line is 3 x 33.33
    assert.equal(lineTotal({ quantity: 3, unit_price: 33.333, discount_percent: 0 }), 99.99)
    assert.equal(lineTotal(emptyItem()), 0)
  })
})

describe('validateSalesDocForm', () => {
  const base = {
    referenceId: 'NONE',
    customerName: 'A',
    saleType: 'project',
    issueDate: '2026-12-02',
    dueDate: '2026-12-31',
    items: [{ item_name: 'x', quantity: 1, unit_price: 10 }],
  }
  it('accepts a valid unreferenced BL', () => {
    assert.deepEqual(validateSalesDocForm('BL', base), { ok: true, errors: {} })
  })
  it('rejects qty 0, blank name, negative price', () => {
    const r = validateSalesDocForm('BL', { ...base, items: [{ item_name: '', quantity: 0, unit_price: -1 }] })
    assert.equal(r.ok, false)
    assert.ok(r.errors['items.0.item_name'])
    assert.ok(r.errors['items.0.quantity'])
    assert.ok(r.errors['items.0.unit_price'])
  })
  it('unreferenced BL needs customer, sale type and items', () => {
    const r = validateSalesDocForm('BL', { ...base, customerName: ' ', saleType: '', items: [] })
    assert.ok(r.errors.customerName)
    assert.ok(r.errors.saleType)
    assert.ok(r.errors.items)
  })
  it('referenced BL skips party and item rules', () => {
    assert.equal(validateSalesDocForm('BL', { referenceId: 'q1', installmentSeq: 1, issueDate: '2026-12-02', dueDate: '2026-12-31' }).ok, true)
  })
  it('BL from a QT needs an installment', () => {
    assert.ok(validateSalesDocForm('BL', { referenceId: 'q1', issueDate: '2026-12-02', dueDate: '2026-12-31' }).errors.installmentSeq)
  })
  it('INV requires slip and cash/bank account', () => {
    const r = validateSalesDocForm('INV', {
      referenceId: 'b1',
      issueDate: '2026-12-02',
      receivedDate: '2026-12-02',
      receiveAccountCode: '4110-02',
      slipKeys: [],
    })
    assert.ok(r.errors.slipKeys)
    assert.ok(r.errors.receiveAccountCode)
  })
  it('CN requires an INV reference', () => {
    assert.ok(validateSalesDocForm('CN', { referenceId: '' }).errors.referenceId)
    assert.ok(validateSalesDocForm('CN', { referenceId: 'NONE' }).errors.referenceId)
  })
})

describe('buildDocHeader', () => {
  it('maps form to RPC header keys and drops UI-only keys', () => {
    const h = buildDocHeader('BL', {
      referenceId: 'NONE',
      issueDate: '2026-12-02',
      dueDate: '2026-12-31',
      customerName: 'A',
      customerTaxId: '0105',
      customerId: '',
      projectId: 'p1',
      saleType: 'product',
      vatPoint: 'bl',
      taxType: 'vat_excluded',
      vatRate: 7,
      whtRate: 0,
      discountAmount: 0,
      notes: '',
      items: [],
      slipKeys: [],
    })
    assert.deepEqual(h, {
      issue_date: '2026-12-02',
      due_date: '2026-12-31',
      customer_name: 'A',
      customer_tax_id: '0105',
      customer_id: null,
      project_id: 'p1',
      sale_type: 'product',
      vat_point: 'bl',
      tax_type: 'vat_excluded',
      vat_rate: 7,
      wht_rate: 0,
      discount_amount: 0,
      notes: null,
    })
  })
  it('INV header has received_date and no due_date / vat_point', () => {
    const h = buildDocHeader('INV', { issueDate: '2026-12-02', receivedDate: '2026-12-03', dueDate: 'x', vatPoint: 'bl' })
    assert.equal(h.received_date, '2026-12-03')
    assert.equal('due_date' in h, false)
    assert.equal('vat_point' in h, false)
  })
})

describe('referenceOptions', () => {
  it('NONE first for BL and INV, absent for CN', () => {
    assert.equal(referenceOptions('BL', [])[0].value, 'NONE')
    assert.equal(referenceOptions('INV', [])[0].value, 'NONE')
    assert.equal(referenceOptions('CN', []).some((o) => o.value === 'NONE'), false)
  })
  it('lists candidates with doc number badge', () => {
    const [, opt] = referenceOptions('INV', [{ id: 'b1', invoice_no: 'BL2026120001', customer_name: 'A', total_amount: 1070, status: 'รอเก็บเงิน' }])
    assert.equal(opt.value, 'b1')
    assert.equal(opt.badge, 'BL2026120001')
  })
})

describe('minor fixes: item rounding and discount', () => {
  const base = {
    referenceId: 'NONE',
    customerName: 'A',
    saleType: 'project',
    issueDate: '2026-12-02',
    dueDate: '2026-12-31',
  }
  it('M3: qty that rounds to 0.00 is refused (DB stores numeric(12,2))', () => {
    const r = validateSalesDocForm('BL', { ...base, items: [{ item_name: 'x', quantity: 0.004, unit_price: 10 }] })
    assert.equal(r.errors['items.0.quantity'], 'จำนวนต้องมากกว่า 0')
  })
  it('M3: line total uses qty and price rounded to 2 dp, like the stored row', () => {
    assert.equal(lineTotal({ quantity: 1.006, unit_price: 100, discount_percent: 0 }), 101)
    assert.equal(lineTotal({ quantity: 1, unit_price: 10.004, discount_percent: 0 }), 10)
  })
  it('M4: discount % outside 0-100 is refused', () => {
    const r = validateSalesDocForm('BL', { ...base, items: [{ item_name: 'x', quantity: 1, unit_price: 10, discount_percent: 150 }] })
    assert.equal(r.errors['items.0.discount_percent'], 'ส่วนลดต้องอยู่ระหว่าง 0-100%')
  })
})

describe('zeroPriceWarning', () => {
  it('names the lines that would be saved at 0 baht', () => {
    const msg = zeroPriceWarning([
      { item_name: 'สายไฟ', unit_price: 100 },
      { item_name: 'กาว', unit_price: 0 },
      { item_name: 'น็อต', unit_price: '' },
      { item_name: 'เทป', unit_price: '0.004' }, // saved with 2 decimals: 0.00
    ])
    assert.match(msg, /3 รายการ/)
    for (const s of ['2. กาว', '3. น็อต', '4. เทป']) assert.ok(msg.includes(s), s)
    assert.doesNotMatch(msg, /สายไฟ/)
  })
  it('is empty when every line has a price', () => {
    assert.equal(zeroPriceWarning([{ item_name: 'a', unit_price: '0.01' }]), '')
    assert.equal(zeroPriceWarning([]), '')
  })
})
