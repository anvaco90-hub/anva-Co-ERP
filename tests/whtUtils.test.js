import test from 'node:test'
import assert from 'node:assert/strict'
import {
  resolveWhtTaxType,
  computeWhtAmount,
  computeWhtLineItem,
  computeWhtDocumentSummary,
  findWhtDuplicates,
} from '../src/lib/whtUtils.js'
import { entityTypeWarning, mergeUnifiedEntities, whtFormWarning } from '../src/lib/contactsUtils.js'

test('resolveWhtTaxType maps juristic to WHT_53 and natural person to WHT_3', () => {
  assert.equal(resolveWhtTaxType('บริษัท อันวา โซลาร์ จำกัด'), 'WHT_53')
  assert.equal(resolveWhtTaxType('นายวิชัย ช่างไฟ'), 'WHT_3')
})

test('resolveWhtTaxType: tax ID, then name, then the register', () => {
  assert.equal(resolveWhtTaxType('ร้านวัสดุ', 'individual', '0-1055-12345-67-8'), 'WHT_53')
  assert.equal(resolveWhtTaxType('บริษัท ก จำกัด', 'corporate', '3101234567890'), 'WHT_3')
  assert.equal(resolveWhtTaxType('บริษัท ก จำกัด', 'individual', '0000000000000'), 'WHT_53') // placeholder ID is ignored
  assert.equal(resolveWhtTaxType('นายสมชาย', 'corporate'), 'WHT_3')
  assert.equal(resolveWhtTaxType('SCG', 'corporate'), 'WHT_53')
  assert.equal(resolveWhtTaxType('SCG', 'individual'), 'WHT_3')
  assert.equal(resolveWhtTaxType('Prince Shop'), 'WHT_3') // "inc" inside a word
})

test('whtFormWarning speaks only when the tax ID contradicts the form', () => {
  assert.match(whtFormWarning('WHT_53', '6666666666666'), /ภ\.ง\.ด\.3$/)
  assert.match(whtFormWarning('WHT_3', '0105512345678'), /ภ\.ง\.ด\.53$/)
  assert.equal(whtFormWarning('WHT_3', '6666666666666'), '')
  assert.equal(whtFormWarning('WHT_3K', '6666666666666'), '') // 3ก is a person's form too
  assert.equal(whtFormWarning('WHT_2', '0105512345678'), '')
  for (const id of ['', '12345', '0000000000000', '9123456789012']) assert.equal(whtFormWarning('WHT_53', id), '')
})

test('entityTypeWarning compares the register with the tax ID', () => {
  assert.match(entityTypeWarning('corporate', '6666666666666'), /เลขบุคคลธรรมดา/)
  assert.match(entityTypeWarning('individual', '0105512345678'), /เลขนิติบุคคล/)
  assert.equal(entityTypeWarning('corporate', '0105512345678'), '')
  assert.equal(entityTypeWarning('corporate', ''), '')
})

test('merged vendors keep entity_type', () => {
  const [v] = mergeUnifiedEntities([{ id: 'c1', business_name: 'SCG', is_vendor: true, entity_type: 'corporate' }], [], 'vendor')
  assert.equal(v.entity_type, 'corporate')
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

test('applyIncomeSpec fills "(กรุณาระบุ)" with user text, keeps other labels', async () => {
  const { applyIncomeSpec, needsIncomeSpec, WHT_INCOME_TYPES } = await import('../src/lib/whtUtils.js')
  assert.equal(applyIncomeSpec('6. อื่นๆ (กรุณาระบุ)', 'ค่าซ่อมเครื่อง'), '6. อื่นๆ (ค่าซ่อมเครื่อง)')
  assert.equal(applyIncomeSpec('6. อื่นๆ (กรุณาระบุ)', '  '), '6. อื่นๆ (กรุณาระบุ)')
  assert.equal(applyIncomeSpec('ค่าบริการ / ค่าจ้างทำของ', 'x'), 'ค่าบริการ / ค่าจ้างทำของ')
  assert.equal(needsIncomeSpec('4. (ข)(2.5) อื่นๆ (กรุณาระบุ)'), true)
  // 50 ทวิ items 1-6 are all present
  for (const n of ['1.', '2.', '3.', '4. (ก)', '5.', '6.']) assert.ok(WHT_INCOME_TYPES.some((t) => t.label.startsWith(n)), n)
})

test('matchesWhtFilingFilter: pending / filed / filed-date range', async () => {
  const { matchesWhtFilingFilter, isWhtFiled } = await import('../src/lib/whtUtils.js')
  const pending = { status: 'รอยื่นภาษี' }
  const cancelled = { status: 'ยกเลิก' }
  const filed = { status: 'ยื่นภาษีแล้ว', filed_at: '2026-12-07T09:00:00+07:00' }
  assert.equal(isWhtFiled(filed), true)
  assert.equal(matchesWhtFilingFilter(pending, 'PENDING'), true)
  assert.equal(matchesWhtFilingFilter(cancelled, 'PENDING'), false)
  assert.equal(matchesWhtFilingFilter(filed, 'PENDING'), false)
  assert.equal(matchesWhtFilingFilter(filed, 'FILED'), true)
  assert.equal(matchesWhtFilingFilter(pending, 'ALL'), true)
  assert.equal(matchesWhtFilingFilter(filed, 'FILED', { filedFrom: '2026-12-01', filedTo: '2026-12-07' }), true)
  assert.equal(matchesWhtFilingFilter(filed, 'FILED', { filedFrom: '2026-12-08' }), false)
  assert.equal(matchesWhtFilingFilter(pending, 'ALL', { filedFrom: '2026-12-01' }), false)
})

test('buildWhtTaxRows: one row per line with its own rate, base and tax; empty lines skipped', async () => {
  const { buildWhtTaxRows, computeWhtDocumentSummary } = await import('../src/lib/whtUtils.js')
  const items = [
    { income_type: 'ค่าบริการ', wht_rate: 3, amount: 1000, vat_type: 'exclude' },
    { income_type: 'ค่าอื่น', wht_rate: 3, amount: '', vat_type: 'exclude' },
    { income_type: 'ค่าเช่า', wht_rate: 5, amount: 2140, vat_type: 'include' },
  ]
  const rows = buildWhtTaxRows({ document_no: 'WT1', tax_type: 'WHT_53' }, items, computeWhtDocumentSummary(items).lineResults)
  assert.deepEqual(rows.map((r) => [r.document_no, r.income_type, r.wht_rate, r.base_amount, r.vat_amount, r.wht_amount]), [
    ['WT1', 'ค่าบริการ', 3, 1000, 70, 30],
    ['WT1', 'ค่าเช่า', 5, 2000, 140, 100],
  ])
})

test('the filed date filter uses the Thai calendar day, not the UTC one', async () => {
  const { matchesWhtFilingFilter } = await import('../src/lib/whtUtils.js')
  const row = { status: 'ยื่นภาษีแล้ว', filed_at: '2026-12-14T18:30:00+00:00' }
  assert.equal(matchesWhtFilingFilter(row, 'ALL', { filedFrom: '2026-12-15', filedTo: '2026-12-15' }), true)
})

test('findWhtDuplicates finds documents that a manual document would count twice', () => {
  const head = { contact_id: 'c1', recipient_tax_id: '1111111111111', recipient_name: 'ร้าน ก', tax_month: 12, tax_year: 2026, refs: [null] }
  const paid = {
    document_no: 'WT-1', source_doc_no: 'EXP2026120036 (PV2026120051)', journal_entry_id: 'j1', contact_id: 'c1',
    tax_month: 12, tax_year: 2026, base_amount: 100, wht_amount: 3, status: 'รอยื่นภาษี',
  }
  const nos = (rows, h = head, origin) => findWhtDuplicates(rows, h, origin).map((d) => d.document_no)

  assert.deepEqual(nos([paid]), ['WT-1'])
  assert.deepEqual(nos([{ ...paid, contact_id: null, recipient_tax_id: '1-1111-11111-11-1' }]), ['WT-1'], 'tax id')
  assert.deepEqual(nos([{ ...paid, contact_id: null, party_name: 'ร้าน ก' }]), ['WT-1'], 'name when the row has no tax id')
  assert.deepEqual(nos([{ ...paid, contact_id: null, recipient_tax_id: '2222222222222', recipient_name: 'ร้าน ก' }]), [], 'other tax id')
  assert.deepEqual(nos([{ ...paid, contact_id: null }]), [], 'unknown payee')
  assert.deepEqual(nos([{ ...paid, status: 'ยกเลิก' }]), [], 'cancelled')
  const manual = { ...paid, document_no: 'WT-2', source_doc_no: null, journal_entry_id: null, vendor_tax_invoice_no: 'EXP2026120036, PO2026-0054' }
  assert.deepEqual(nos([paid, manual]), ['WT-1', 'WT-2'], 'manual documents count too')
  assert.deepEqual(nos([paid, manual], head, 'manual'), ['WT-2'], 'a payment is compared with manual documents only')
  assert.deepEqual(nos([paid, manual], { ...head, document_no: 'WT-2' }), ['WT-1'], 'not a duplicate of itself')
  assert.deepEqual(nos([{ ...paid, tax_month: 11 }]), [], 'other month')

  const withRef = (ref) => ({ ...head, refs: [ref] })
  assert.deepEqual(nos([{ ...paid, tax_month: 11 }], withRef('exp2026120036')), ['WT-1'], 'reference in another month')
  assert.deepEqual(nos([{ ...paid, tax_month: 11 }], withRef('PV2026120051')), ['WT-1'], 'payment number')
  assert.deepEqual(nos([{ ...paid, tax_month: 11 }], withRef('EXP')), [], 'part of a number')

  assert.deepEqual(nos([{ ...manual, tax_month: 11 }], withRef('PO2026-0054')), ['WT-2'], 'number typed in a manual document')
  assert.deepEqual(nos([{ ...manual, tax_month: 11, vendor_tax_invoice_no: '-' }], withRef('-')), [], 'a dash is not a number')

  const [doc] = findWhtDuplicates([paid, { ...paid, base_amount: 50.5, wht_amount: 1.52 }], head)
  assert.equal(doc.base, 150.5)
  assert.equal(doc.wht, 4.52)
})
