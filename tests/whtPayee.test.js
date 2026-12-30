import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveWhtRow, whtRowsForOutput, whtDocKey } from '../src/lib/whtPayee.js'

const contact = { company_name: 'บริษัท ข', tax_id: '0-1055-66012-34-5', branch_code: '00002', address: '2 ถนน', postal_code: '10250' }
const row = { id: '1', tax_type: 'WHT_53', document_no: 'WT1', document_date: '2026-12-01', base_amount: '100.00', wht_rate: '3', wht_amount: '3.00', status: 'รอยื่นภาษี' }

test('row fields win over the contact', () => {
  const r = resolveWhtRow({ ...row, recipient_name: 'ก', recipient_tax_id: '1234567890123', recipient_address: '1 ซอย', recipient_branch: '00001' }, contact)
  assert.deepEqual([r.name, r.taxId, r.address, r.branchCode, r.missing], ['ก', '1234567890123', '1 ซอย', '00001', []])
})

test('a blank row falls back to the contact, tax id as 13 digits', () => {
  const r = resolveWhtRow(row, contact)
  assert.deepEqual([r.name, r.taxId, r.address, r.branchCode], ['บริษัท ข', '0105566012345', '2 ถนน 10250', '00002'])
  assert.deepEqual([r.base, r.rate, r.wht, r.condition, r.form], [100, 3, 3, 1, 'WHT_53'])
  assert.deepEqual(r.missing, [])
})

test('party_name is the last resort, and what is missing is listed', () => {
  const r = resolveWhtRow({ ...row, party_name: 'นาย ค' })
  assert.equal(r.name, 'นาย ค')
  assert.deepEqual(r.missing, ['เลขผู้เสียภาษี', 'ที่อยู่'])
  assert.deepEqual(resolveWhtRow({ ...row, recipient_tax_id: '123' }).missing, ['ชื่อ', 'เลขผู้เสียภาษี', 'ที่อยู่'])
})

test('a placeholder tax id on the row does not hide the contact one', () => {
  for (const placeholder of ['-', '0000000000000', '123']) {
    assert.equal(resolveWhtRow({ ...row, recipient_tax_id: placeholder }, contact).taxId, '0105566012345', placeholder)
  }
})

test('an all-zero tax id is missing data', () => {
  assert.ok(resolveWhtRow({ ...row, recipient_tax_id: '0000000000000' }).missing.includes('เลขผู้เสียภาษี'))
})

test('cancelled rows are not output', () => {
  assert.deepEqual(whtRowsForOutput([{ id: 1, status: 'ยกเลิก' }, { id: 2, status: 'รอยื่นภาษี' }]).map((r) => r.id), [2])
})

test('a postal code already in the contact address is not appended again', () => {
  assert.equal(resolveWhtRow(row, { ...contact, address: '2 ถนน 10250' }).address, '2 ถนน 10250')
  assert.equal(resolveWhtRow(row, { ...contact, address: '' }).address, '')
})

test('the same document number on another date is another certificate', () => {
  const key = (date) => whtDocKey(resolveWhtRow({ ...row, document_date: date }, contact))
  assert.notEqual(key('2026-01-31'), key('2026-02-28'))
  assert.equal(key('2026-01-31'), key('2026-01-31'))
})
