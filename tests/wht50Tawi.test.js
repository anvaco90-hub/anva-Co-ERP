import test from 'node:test'
import assert from 'node:assert/strict'
import { groupCertificates, build50TawiHtml, build50TawiPages, incomeFormRow } from '../src/lib/wht50Tawi.js'
import { siblingIds } from '../src/lib/whtPayee.js'
import { WHT_INCOME_TYPES, applyIncomeSpec } from '../src/lib/whtUtils.js'

const payer = { name: 'บริษัท ก', taxId: '0105500000001', branchCode: '00000', address: '1 ถนน', postcode: '10100', signerName: 'ผู้ลงนาม' }
const line = { id: '1', documentNo: 'WT1', date: '2026-12-01', form: 'WHT_53', name: 'บริษัท ข', taxId: '0105566012345', branchCode: '00002', address: '2 ถนน', incomeType: 'ค่าบริการ', base: 1000, rate: 3, wht: 30, condition: 2, status: 'รอยื่นภาษี', missing: [] }
// the amount cells of one form row, and the 13 filled tax id boxes of each party
const cellsOf = (html, row) => [...html.match(new RegExp(`<tr data-row="${row}">.*?</tr>`))[0].matchAll(/<td[^>]*>(.*?)<\/td>/g)].slice(1).map((m) => m[1])
const taxIds = (html) => [...html.matchAll(/<b>(\d?)<\/b>/g)].map((m) => m[1]).join('')
const ticked = (html) => [...html.matchAll(/<span class="box">✓<\/span> (\(\d\)[^<]*(?:<strong>[^<]*<\/strong>)?)/g)].map((m) => m[1].replace(/<\/?strong>/g, ''))
const two = [line, { ...line, id: '2', incomeType: 'ค่าเช่าอสังหาริมทรัพย์ / ยานพาหนะ', base: 2000, rate: 5, wht: 100 }]

test('one certificate per document and payee; cancelled rows left out', () => {
  const certs = groupCertificates([...two, { ...line, id: '3', documentNo: 'WT2' }, { ...line, id: '4', status: 'ยกเลิก' }])
  assert.deepEqual(certs.map((c) => [c.rows.length, c.payee.name]), [[2, 'บริษัท ข'], [1, 'บริษัท ข']])
})

test('certificate shows both parties, sums lines of one form row, totals, words and boxes', () => {
  const html = build50TawiHtml({ payer, certificate: groupCertificates(two)[0] })
  assert.equal(taxIds(html), '01055000000010105566012345')
  assert.deepEqual(cellsOf(html, '5'), ['01 ธ.ค. 2569', '3,000.00', '130.00'])
  for (const text of ['หนึ่งร้อยสามสิบบาทถ้วน', 'บริษัท ข (สาขา 00002)', 'บริษัท ก (สำนักงานใหญ่)']) assert.ok(html.includes(text), text)
  assert.deepEqual(ticked(html), ['(7) ภ.ง.ด.53', '(2) ออกให้ตลอดไป'])
  assert.ok(!html.includes('<img'))
})

test('every row of the official form prints, unused ones blank', () => {
  const html = build50TawiHtml({ payer, certificate: groupCertificates([line])[0] })
  for (const row of ['1', '2', '3', '4a', '4b11', '4b12', '4b13', '4b14', '4b21', '4b22', '4b23', '4b24', '4b25', '6']) assert.deepEqual(cellsOf(html, row), ['', '', ''], row)
})

test('each form type ticks its own box', () => {
  const box = (form) => ticked(build50TawiHtml({ payer, certificate: groupCertificates([{ ...line, form, condition: 1 }])[0] }))[0]
  assert.deepEqual(['WHT_1', 'WHT_1K', 'WHT_2', 'WHT_2K', 'WHT_3', 'WHT_3K', 'WHT_53'].map(box), ['(1) ภ.ง.ด.1ก', '(1) ภ.ง.ด.1ก', '(3) ภ.ง.ด.2', '(5) ภ.ง.ด.2ก', '(4) ภ.ง.ด.3', '(6) ภ.ง.ด.3ก', '(7) ภ.ง.ด.53'])
})

test('every income type lands on its form row', () => {
  const expected = { '40_2_SERVICE': '5', '40_8_TRANSPORT': '5', '40_8_AD': '5', '40_5_RENT': '5', '40_1_SALARY': '1', '40_8_REWARD': '5', '50T_1': '1', '50T_2': '2', '50T_3': '3', '50T_4A': '4a', '50T_4B11': '4b11', '50T_4B12': '4b12', '50T_4B13': '4b14', '50T_4B21': '4b21', '50T_4B22': '4b22', '50T_4B23': '4b23', '50T_4B24': '4b24', '50T_4B25': '4b25', '50T_5': '5', '50T_6': '6' }
  for (const type of WHT_INCOME_TYPES) {
    assert.deepEqual(incomeFormRow(type.label), { row: expected[type.code], spec: '' }, type.code)
  }
  assert.equal(incomeFormRow('ค่าบริการ / จ้างทำของ').row, '5')
  assert.equal(incomeFormRow('').row, '5')
  assert.deepEqual(incomeFormRow('ค่าซ่อมหลังคา'), { row: '6', spec: 'ค่าซ่อมหลังคา' })
})

test('text typed into a (ระบุ) blank is printed in it', () => {
  for (const [code, row] of [['50T_4B13', '4b14'], ['50T_4B25', '4b25'], ['50T_6', '6']]) {
    const label = WHT_INCOME_TYPES.find((t) => t.code === code).label
    assert.deepEqual(incomeFormRow(applyIncomeSpec(label, 'ค่าซ่อม (ด่วน)')), { row, spec: 'ค่าซ่อม (ด่วน)' }, code)
  }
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

test('the certificate prints its line number on the attachment sheet', () => {
  const [certificate] = groupCertificates([line])
  assert.match(build50TawiHtml({ payer, certificate: { ...certificate, seq: '7' } }), /<span class="seq">7<\/span>/)
})
