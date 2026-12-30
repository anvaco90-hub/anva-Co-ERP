import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeTaxId, validateCompanyProfile, branchLabel, fromRow, companyTaxLine, companyAddressLine } from '../src/lib/companyProfile.js'

test('tax id keeps digits only', () => {
  assert.equal(normalizeTaxId('0-1055-66012-34-5'), '0105566012345')
  assert.equal(normalizeTaxId(null), '')
})

test('validation: tax id may be empty, otherwise 13 digits; name and branch are required', () => {
  assert.deepEqual(validateCompanyProfile({ name: 'ก', taxId: '', branchCode: '00000' }), [])
  assert.equal(validateCompanyProfile({ name: ' ', taxId: '123', branchCode: '1' }).length, 3)
})

test('branch label', () => {
  assert.equal(branchLabel('00000'), 'สำนักงานใหญ่ (สาขา 00000)')
  assert.equal(branchLabel('00002'), 'สาขา 00002')
})

test('a missing row reads as blank fields, not undefined', () => {
  const p = fromRow(null)
  assert.equal(p.name, '')
  assert.equal(p.taxId, '')
  assert.equal(p.address, '')
  assert.equal(p.branchCode, '00000')
})

test('print header lines are empty when the field is not filled in', () => {
  const blank = fromRow(null)
  assert.equal(companyTaxLine(blank), '')
  assert.equal(companyAddressLine(blank), '')
  const p = fromRow({ tax_id: '0105566012345', address: '1 ถนนก', postcode: '10250', phone: '02' })
  assert.equal(companyTaxLine(p), 'เลขประจำตัวผู้เสียภาษีอากร: 0105566012345 | สำนักงานใหญ่ (สาขา 00000)')
  assert.equal(companyAddressLine(p), '1 ถนนก 10250 · โทร. 02')
})
