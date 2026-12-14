import test from 'node:test'
import assert from 'node:assert/strict'
import { parseThaiAddress, splitPayeeName, pndLines, pndSeqOf, buildRdFile, returnRows, payrollTaxRows, returnTotals, filedTotalsChanged } from '../src/lib/rdFile.js'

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
  assert.deepEqual(h, ['H', '0000', '0105566000001', '000000', '1', 'PND53', '0105566000001', '000000', 'สำนักงานใหญ่', '1', '0', '0', '0', '12', '2569', 'V', '00', '1', '100.00', '3.00', '0.00', '3.00', '0.00', 'USER1', '1'])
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
  assert.throws(() => build([row()], { form: 'WHT_2' }), /ยังไม่มีไฟล์ยื่นแบบ/)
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

const pay = (over = {}) => ({ emp_id: 'e1', emp_name: 'นายสมชาย ใจดี', id_card_no: '1-1017-00000-00-1', address: '12 ต.สุเทพ อ.เมือง จ.เชียงใหม่ 50200', pay_date: '2026-12-15', gross_pay: 15000, wht_amount: 100, ...over })
const salaries = [
  pay(), pay({ pay_date: '2026-12-31', gross_pay: 15000, wht_amount: 150.5 }),
  pay({ pay_date: '2026-11-30', gross_pay: 20000, wht_amount: 200 }),
  pay({ emp_id: 'e2', emp_name: 'นางสาวกานดา ดีใจ', id_card_no: '1101700000002', gross_pay: 9000, wht_amount: 0 }),
  pay({ pay_date: '2025-12-31' }),
]

test('payroll lines: one per employee and period, zero tax included', () => {
  const month = payrollTaxRows(salaries, { form: 'WHT_1', year: 2026, month: 12 })
  assert.deepEqual(month.map((r) => [r.name, r.taxId, r.date, r.base, r.wht]), [
    ['นางสาวกานดา ดีใจ', '1101700000002', '2026-12-15', 9000, 0],
    ['นายสมชาย ใจดี', '1101700000001', '2026-12-31', 30000, 250.5],
  ])
  const year = payrollTaxRows(salaries, { form: 'WHT_1K', year: 2026 })
  assert.deepEqual(year.map((r) => [r.date, r.base, r.wht]), [['2026-12-31', 9000, 0], ['2026-12-31', 50000, 450.5]])
})

test('PND1 file: 22 header fields, 26 detail fields, income code 1', () => {
  const rows = payrollTaxRows(salaries, { form: 'WHT_1', year: 2026, month: 12 })
  const file = build(rows, { form: 'WHT_1' })
  assert.equal(file.fileName, 'PND1_0105566000001_000000_2569_12_00_00.txt')
  const [h, , d] = fields(file)
  assert.deepEqual(h, ['H', '0000', '0105566000001', '000000', '1', 'PND1', '0105566000001', '000000', 'สำนักงานใหญ่', '0', '12', '2569', 'V', '00', '2', '39000.00', '250.50', '0.00', '250.50', '0.00', 'USER1', '1'])
  assert.equal(d.length, 26)
  assert.deepEqual(d.slice(0, 14), ['D', '2', '000000', '1101700000001', '0000000000', 'นาย', 'สมชาย', 'ใจดี', '31122569', '0.00', '30000.00', '250.50', '1', '1'])
  assert.deepEqual(d.slice(18), ['12', '', '', '', 'สุเทพ', 'เมือง', 'เชียงใหม่', '50200'])
})

test('PND1 annual file uses month 00 and the last day of the year', () => {
  const file = build(payrollTaxRows(salaries, { form: 'WHT_1K', year: 2026 }), { form: 'WHT_1K' })
  assert.equal(file.fileName, 'PND1A_0105566000001_000000_2569_00_00_00.txt')
  const [h, d] = fields(file)
  assert.deepEqual([h[5], h[10], d[8]], ['PND1A', '00', '31122569'])
})

test('PND1 stops on a missing id card, surname or district', () => {
  const rows = payrollTaxRows([pay({ emp_name: 'สมชาย', id_card_no: null, address: '12 ถนนกลาง' })], { form: 'WHT_1', year: 2026, month: 12 })
  assert.throws(() => build(rows, { form: 'WHT_1' }), /สมชาย \(เลขบัตรประชาชน, นามสกุล, อำเภอ\/เขต, จังหวัด, รหัสไปรษณีย์\)/)
})

test('paid payroll with no employee record says so, not which field to fill', () => {
  const [line] = payrollTaxRows([pay({ emp_id: null, id_card_no: null, address: null })], { form: 'WHT_1', year: 2026, month: 12 })
  assert.deepEqual(line.missing, ['ไม่พบในทะเบียนพนักงาน'])
})

test('a title is not cut off a first name that only starts like one', () => {
  assert.deepEqual(splitPayeeName('นายิกา ใจดี', 'WHT_1'), { title: '-', first: 'นายิกา', last: 'ใจดี' })
  assert.deepEqual(splitPayeeName('นางสาวิตรี ใจดี', 'WHT_1'), { title: 'นาง', first: 'สาวิตรี', last: 'ใจดี' })
  assert.deepEqual(splitPayeeName('นายอำนาจ ใจดี', 'WHT_1'), { title: 'นาย', first: 'อำนาจ', last: 'ใจดี' })
})

test('payroll that changed after filing is noticed', () => {
  const rows = payrollTaxRows(salaries, { form: 'WHT_1', year: 2026, month: 12 })
  const filed = returnTotals(rows)
  assert.deepEqual(filed, { total_gross: 39000, total_wht: 250.5 })
  assert.equal(filedTotalsChanged(filed, rows), false)
  assert.equal(filedTotalsChanged({ total_gross: '39000.00', total_wht: '250.50' }, rows), false)
  assert.equal(filedTotalsChanged({ ...filed, total_wht: 100 }, rows), true)
  // filed before the totals were stored, or not filed
  assert.equal(filedTotalsChanged({ total_gross: null, total_wht: null }, rows), false)
  assert.equal(filedTotalsChanged(null, rows), false)
})
