import test from 'node:test'
import assert from 'node:assert/strict'
import { parseThaiAddress, splitPayeeName, pndLines, pndSeqOf, buildRdFile, returnRows } from '../src/lib/rdFile.js'

const company = { name: 'บริษัท เอ จำกัด', taxId: '0105566000001', branchCode: '00000' }
const row = (over = {}) => ({
  id: 'r1', documentNo: 'WT1', date: '2026-12-01', form: 'WHT_53', name: 'บริษัท ข จำกัด', taxId: '0105566012345',
  address: '99/1 ม.2 ซ.สุขใจ 3 ถ.พระราม 9 แขวงห้วยขวาง เขตห้วยขวาง กรุงเทพมหานคร 10310',
  incomeType: 'ค่าบริการ / ค่าจ้างทำของ', base: 100, rate: 3, wht: 3, condition: 1, status: 'รอยื่นภาษี', missing: [], ...over,
})
const build = (rows, over = {}) => buildRdFile({ form: 'WHT_53', rows, company, year: 2026, month: 12, userId: 'USER1', ...over })
const fields = (file) => file.content.split('\r\n').filter(Boolean).map((l) => l.split('|'))

test('a Bangkok address splits into the fields of the file', () => {
  assert.deepEqual(parseThaiAddress(row().address), {
    building: '', village: '', addNo: '99/1', moo: '2', soi: 'สุขใจ 3', street: 'พระราม 9',
    tambon: 'ห้วยขวาง', amphur: 'ห้วยขวาง', province: 'กรุงเทพมหานคร', postal: '10310',
  })
})

test('a province written without its prefix is still found', () => {
  const a = parseThaiAddress('12 หมู่ 5 ต.สุเทพ อ.เมือง เชียงใหม่ 50200')
  assert.deepEqual([a.addNo, a.moo, a.tambon, a.amphur, a.province, a.postal], ['12', '5', 'สุเทพ', 'เมือง', 'เชียงใหม่', '50200'])
})

test('village and building text is kept', () => {
  assert.equal(parseThaiAddress('5 หมู่บ้านสุขสันต์ ถ.กลาง จ.ระยอง 21000').village, 'หมู่บ้านสุขสันต์')
  assert.equal(parseThaiAddress('5 อาคารเอ ถ.กลาง จ.ระยอง 21000').building, 'อาคารเอ')
})

test('payee names split into title, first name and surname', () => {
  assert.deepEqual(splitPayeeName('บริษัท ข จำกัด', 'WHT_53'), { title: 'บริษัท', first: 'ข จำกัด', last: '' })
  assert.deepEqual(splitPayeeName('หจก.รุ่งเรือง', 'WHT_53'), { title: 'ห้างหุ้นส่วนจำกัด', first: 'รุ่งเรือง', last: '' })
  assert.deepEqual(splitPayeeName('นางสาวสมหญิง ใจ ดี', 'WHT_3'), { title: 'นางสาว', first: 'สมหญิง', last: 'ใจ ดี' })
  assert.deepEqual(splitPayeeName('สมชาย ใจดี', 'WHT_3'), { title: '-', first: 'สมชาย', last: 'ใจดี' })
  assert.equal(splitPayeeName('ACME Ltd', 'WHT_53').title, '')
})

test('one sequence number per payee, at most three payments each', () => {
  const rows = [1, 2, 3, 4].map((i) => row({ id: `r${i}`, documentNo: `WT${i}`, date: `2026-12-0${i}` }))
  rows.push(row({ id: 'x', documentNo: 'WT0', date: '2026-12-02', taxId: '0105566099999' }))
  const lines = pndLines(rows)
  assert.deepEqual(lines.map((l) => [l.seq, l.rows.map((r) => r.id).join()]), [[1, 'r1,r2,r3'], [2, 'r4'], [3, 'x']])
  assert.equal(pndSeqOf(lines, [rows[2], rows[3]]), '1, 2')
  assert.equal(pndSeqOf(lines, [rows[4]]), '3')
})

test('cancelled rows take no sequence number', () => {
  assert.equal(pndLines([row({ status: 'ยกเลิก' })]).length, 0)
})

test('PND53 file: header, detail, file name and no BOM', () => {
  const file = build([row()])
  assert.equal(file.fileName, 'PND53_0105566000001_000000_2569_12_00_00.txt')
  assert.ok(file.content.startsWith('H|'))
  assert.ok(file.content.endsWith('\r\n'))
  const [h, d] = fields(file)
  assert.deepEqual(h, ['H', '0000', '0105566000001', '000000', '1', 'PND53', '0105566000001', '000000', 'สำนักงานใหญ่', '1', '0', '0', '0', '12', '2569', 'V', '00', '1', '100.00', '3.00', '0.00', '3.00', '0.00', 'USER1', '2'])
  assert.equal(d.length, 38)
  assert.deepEqual(d.slice(0, 14), ['D', '1', '000000', '0105566012345', '0000000000', 'บริษัท', 'ข จำกัด', '', '01122569', '3.00', '100.00', '3.00', 'ค่าบริการ - ค่าจ้างทำของ', '1'])
  assert.deepEqual(d.slice(14, 20), ['00000000', '0.00', '0.00', '0.00', '', ''])
  assert.deepEqual(d.slice(26), ['', '', '', '', '99-1', '2', 'สุขใจ 3', 'พระราม 9', 'ห้วยขวาง', 'ห้วยขวาง', 'กรุงเทพมหานคร', '10310'])
})

test('amounts round half up and the header adds up the rounded details', () => {
  const [h, d] = fields(build([row({ base: 1.005, wht: 1.005 }), row({ id: 'r2', base: 1.005, wht: 1.005 })]))
  assert.equal(d[10], '1.01')
  assert.equal(h[18], '2.02')
  assert.equal(h[19], '2.02')
})

test('forbidden characters are replaced and reported', () => {
  const file = build([row({ name: 'บริษัท เอ&บี "ไทย", จำกัด' })])
  assert.equal(fields(file)[1][6], 'เอและบี ไทย จำกัด')
  assert.deepEqual(file.changes.map((c) => c.to), ['เอและบี ไทย จำกัด', '99-1'])
})

test('PND3 and PND3 annual use their own tax type, month and section flags', () => {
  const person = row({ form: 'WHT_3', name: 'นายสมชาย ใจดี' })
  assert.deepEqual(fields(build([person], { form: 'WHT_3' }))[0].slice(5, 14), ['PND3', '0105566000001', '000000', 'สำนักงานใหญ่', '1', '0', '0', '0', '12'])
  const annual = build([{ ...person, form: 'WHT_3K' }], { form: 'WHT_3K', formType: '1', sendNo: '2' })
  assert.equal(annual.fileName, 'PND3A_0105566000001_000000_2569_00_01_02.txt')
  assert.equal(fields(annual)[0][13], '00')
})

test('PND3 needs district, province and postal code; PND53 does not', () => {
  const bare = row({ form: 'WHT_3', name: 'นายสมชาย ใจดี', address: '1 ถนนกลาง' })
  assert.throws(() => build([bare], { form: 'WHT_3' }), /WT1 นายสมชาย ใจดี.*อำเภอ\/เขต, จังหวัด, รหัสไปรษณีย์/)
  assert.equal(fields(build([row({ address: '1 ถนนกลาง' })])).length, 2)
})

test('the file stops when a payee, the company or the registration code is incomplete', () => {
  assert.throws(() => build([row({ missing: ['ที่อยู่'] })]), /WT1.*ที่อยู่/)
  assert.throws(() => build([row({ name: 'ACME Ltd' })]), /คำนำหน้า/)
  assert.throws(() => build([row({ condition: 4 })]), /เงื่อนไข/)
  assert.throws(() => build([row()], { userId: ' ' }), /รหัสลงทะเบียน/)
  assert.throws(() => build([row()], { company: { name: '', taxId: '' } }), /ข้อมูลบริษัท/)
  assert.throws(() => build([row()], { form: 'WHT_1' }), /ภ\.ง\.ด\.3, 3ก และ 53/)
  assert.throws(() => build([]), /ไม่มีรายการ/)
})

test('a payee with more than three payments is reported once', () => {
  const rows = [1, 2, 3, 4].map((i) => row({ id: `r${i}`, documentNo: `WT${i}`, name: 'ACME Ltd' }))
  assert.throws(() => build(rows), (err) => err.message.split('ACME Ltd').length === 2 && /WT1, WT2, WT3, WT4/.test(err.message))
})

test('one return holds every row of its form and period, filed or not', () => {
  const rec = (id, tax_type, tax_year, tax_month, status = 'รอยื่นภาษี') => ({ id, tax_type, tax_year, tax_month, status })
  const all = [rec('a', 'WHT_53', 2026, 12, 'ยื่นภาษีแล้ว'), rec('b', 'WHT_53', 2026, 12), rec('c', 'WHT_53', 2026, 11), rec('d', 'WHT_3', 2026, 12), rec('e', 'WHT_3K', 2026, 3), rec('f', 'WHT_3K', 2025, 3)]
  const ids = (form) => returnRows(all, { form, year: 2026, month: 12 }).map((r) => r.id)
  assert.deepEqual(ids('WHT_53'), ['a', 'b'])
  assert.deepEqual(ids('WHT_3K'), ['e'])
})
