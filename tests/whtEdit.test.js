import test from 'node:test'
import assert from 'node:assert/strict'
import { toEditRow, describeWhtChanges, mergeEditedRows, BOOKS_NOTE } from '../src/lib/whtEdit.js'
import { resolveWhtRow } from '../src/lib/whtPayee.js'
import { computeWhtDocumentSummary, buildWhtTaxRows, WHT_FORMS } from '../src/lib/whtUtils.js'

const record = (over) => {
  const row = { id: 'a', journal_entry_id: 'jv', tax_type: 'WHT_3', document_no: 'PO1', document_date: '2026-12-14', status: 'รอยื่นภาษี', recipient_name: 'ก', recipient_tax_id: '1234567890123', recipient_address: '1 ถนน', income_type: 'ค่าบริการ', wht_rate: 3, base_amount: 700, vat_amount: 0, wht_amount: 21, ...over }
  return { ...row, payee: resolveWhtRow(row) }
}
const original = [toEditRow(record()), toEditRow(record({ id: 'b', base_amount: 300, wht_amount: 9 }))]

test('seven form types', () => {
  assert.deepEqual(WHT_FORMS.map((f) => f.label), ['ภ.ง.ด.1', 'ภ.ง.ด.1ก', 'ภ.ง.ด.2', 'ภ.ง.ด.2ก', 'ภ.ง.ด.3', 'ภ.ง.ด.3ก', 'ภ.ง.ด.53'])
})

test('nothing edited, nothing reported', () => {
  assert.deepEqual(describeWhtChanges(original, original.map((r) => ({ ...r }))), { changes: [], books: false })
})

test('a payee or form change is reported without touching the books', () => {
  const { changes, books } = describeWhtChanges(original, original.map((r) => ({ ...r, tax_type: 'WHT_1K', recipient_name: 'ข' })))
  assert.deepEqual(changes, ['แบบฟอร์ม: ภ.ง.ด.3 → ภ.ง.ด.1ก', 'ผู้รับเงิน: ก → ข'])
  assert.equal(books, false)
})

test('an amount change is flagged against the books', () => {
  const { changes, books } = describeWhtChanges(original, [{ ...original[0], base_amount: 800, wht_amount: 24 }, original[1]])
  assert.ok(changes.includes('ภาษีหัก: 30.00 → 33.00'))
  assert.equal(books, true)
  assert.ok(BOOKS_NOTE)
})

test('removed lines are cancelled, new ones share the journal link, every row has the same keys', () => {
  const edited = [{ ...original[0], id: 'a' }, { ...original[0], id: undefined, journal_entry_id: undefined, status: undefined }]
  const rows = mergeEditedRows([{ ...original[0], source_doc_no: 'PV1', edit_note: 'เดิม' }, { ...original[1], source_doc_no: 'PV1' }], edited, 'ใหม่', () => 'n1')
  assert.deepEqual(rows.map((r) => [r.id, r.status, r.journal_entry_id]), [['a', 'รอยื่นภาษี', 'jv'], ['n1', 'รอยื่นภาษี', 'jv'], ['b', 'ยกเลิก', 'jv']])
  assert.ok(rows.every((r) => r.edit_note === 'เดิม\nใหม่'))
  assert.ok(rows.every((r) => r.source_doc_no === 'PV1'))
  assert.equal(new Set(rows.map((r) => Object.keys(r).join())).size, 1)
})

test('an untouched line keeps its stored money; a touched one is recalculated', () => {
  const stored = { amount: '700', wht_rate: 3, vat_type: 'none', base: 700, vat: 0, wht: 20.99 }
  const item = { sourceId: 'a', income_type: 'x', amount: '700', wht_rate: 3, vat_type: 'none', stored }
  const build = (it) => buildWhtTaxRows({}, [it], computeWhtDocumentSummary([it]).lineResults)[0]
  assert.deepEqual([build(item).id, build(item).wht_amount], ['a', 20.99])
  assert.equal(build({ ...item, amount: '800' }).wht_amount, 24)
})
