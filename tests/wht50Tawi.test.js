import test from 'node:test'
import assert from 'node:assert/strict'
import { groupCertificates, build50TawiHtml, build50TawiPages } from '../src/lib/wht50Tawi.js'
import { siblingIds } from '../src/lib/whtPayee.js'

const payer = { name: 'บริษัท ก', taxId: '0105500000001', branchCode: '00000', address: '1 ถนน', postcode: '10100', signerName: 'ผู้ลงนาม' }
const line = { id: '1', documentNo: 'WT1', date: '2026-12-01', form: 'WHT_53', name: 'บริษัท ข', taxId: '0105566012345', branchCode: '00002', address: '2 ถนน', incomeType: 'ค่าบริการ', base: 1000, rate: 3, wht: 30, condition: 2, status: 'รอยื่นภาษี', missing: [] }
const two = [line, { ...line, id: '2', incomeType: 'ค่าเช่า', base: 2000, rate: 5, wht: 100 }]

test('one certificate per document and payee; cancelled rows left out', () => {
  const certs = groupCertificates([...two, { ...line, id: '3', documentNo: 'WT2' }, { ...line, id: '4', status: 'ยกเลิก' }])
  assert.deepEqual(certs.map((c) => [c.rows.length, c.payee.name]), [[2, 'บริษัท ข'], [1, 'บริษัท ข']])
})

test('certificate shows both parties, each income line, totals, words and condition', () => {
  const html = build50TawiHtml({ payer, certificate: groupCertificates(two)[0] })
  for (const text of ['0105500000001', '0105566012345', 'ค่าบริการ', 'ค่าเช่า', '3,000.00', '130.00', 'หนึ่งร้อยสามสิบบาทถ้วน', '☑ ออกให้ตลอดไป']) assert.ok(html.includes(text), text)
  assert.ok(!html.includes('E-SIGNATURE'))
  assert.ok(!html.includes('<img'))
})

test('text from records is escaped', () => {
  const cert = groupCertificates([{ ...line, name: '<script>x</script>' }])[0]
  assert.ok(!build50TawiHtml({ payer, certificate: cert }).includes('<script>'))
})

test('a filed document prints the payer stored when it was filed', () => {
  const cert = groupCertificates([{ ...line, status: 'ยื่นภาษีแล้ว', payerSnapshot: { name: 'ชื่อตอนยื่น', tax_id: '0105599999999', branch_code: '00000' } }])[0]
  const html = build50TawiHtml({ payer, certificate: cert })
  assert.ok(html.includes('ชื่อตอนยื่น') && !html.includes('บริษัท ก'))
})

test('incomplete payer or payee stops printing', () => {
  const cert = groupCertificates([line])[0]
  assert.throws(() => build50TawiHtml({ payer: { ...payer, taxId: '' }, certificate: cert }), /ข้อมูลบริษัท/)
  const bad = groupCertificates([{ ...line, missing: ['ที่อยู่'] }])[0]
  assert.throws(() => build50TawiHtml({ payer, certificate: bad }), /WT1.*ที่อยู่/)
})

test('a status change covers the other lines of the same document, payee and status', () => {
  const rows = [...two, { ...line, id: '3', status: 'ยกเลิก' }, { ...line, id: '4', name: 'คนอื่น', taxId: '1111111111111' }].map((payee) => ({ id: payee.id, status: payee.status, payee }))
  assert.deepEqual(siblingIds(rows, rows[0]), ['1', '2'])
})

test('an unlocked or incomplete payer snapshot falls back to the current profile', () => {
  const snapshot = { name: 'ชื่อตอนยื่น', tax_id: '0105599999999', branch_code: '00000' }
  for (const row of [{ ...line, payerSnapshot: snapshot }, { ...line, status: 'ยื่นภาษีแล้ว', payerSnapshot: { ...snapshot, tax_id: '' } }]) {
    const html = build50TawiHtml({ payer, certificate: groupCertificates([row])[0] })
    assert.ok(html.includes('บริษัท ก') && !html.includes('ชื่อตอนยื่น'))
  }
})

test('each certificate decides its own signature unless the caller does', () => {
  const certificates = groupCertificates([{ ...line, includeSignature: true }, { ...line, id: '2', documentNo: 'WT2', includeSignature: false }])
  const signed = (withStamp) => build50TawiPages({ payer, certificates, signatureUrl: 's.png', stampUrl: 't.png', withStamp }).map((p) => p.includes('<img'))
  assert.deepEqual(signed(undefined), [true, false])
  assert.deepEqual(signed(true), [true, true])
  assert.deepEqual(signed(false), [false, false])
})
