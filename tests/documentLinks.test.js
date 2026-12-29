import test from 'node:test'
import assert from 'node:assert/strict'
import { formatLinkLine } from '../src/lib/documentLinks.js'
import { DOC_TYPE_LABEL } from '../src/lib/docTypeLabels.js'

test('known type uses Thai label', () => {
  assert.equal(formatLinkLine({ doc_type: 'INV', doc_no: 'INV-1', status: 'ok' }), 'ใบแจ้งหนี้ INV-1 (ok)')
})
test('unknown type falls back to code', () => {
  assert.equal(formatLinkLine({ doc_type: 'ZZZ', doc_no: 'Z-1', status: 'ok' }), 'ZZZ Z-1 (ok)')
})
test('null doc_no leaves no double space', () => {
  assert.equal(formatLinkLine({ doc_type: 'INV', doc_no: null, status: null }), 'ใบแจ้งหนี้ (-)')
})
// every doc_type that migration 158 document_links() can return must have a Thai label
test('every doc_type emitted by document_links has a label', () => {
  const emitted = ['QT', 'BL', 'INV', 'CN', 'DN', 'PR', 'PO', 'GR', 'AP', 'PV', 'PAY', 'EXP', 'ASSET', 'ISS', 'ADJ', 'LOT', 'JV', 'DEP', 'PAYROLL', 'BOQ', 'RET', 'LABOR', 'FLEET', 'SITE', 'LOAN']
  const missing = emitted.filter((t) => !DOC_TYPE_LABEL[t])
  assert.deepEqual(missing, [])
})
test('delivery note uses the app wording', () => {
  assert.equal(formatLinkLine({ doc_type: 'DN', doc_no: 'DN-2612-0001', status: 'ออกแล้ว' }), 'ใบส่งสินค้า DN-2612-0001 (ออกแล้ว)')
})
