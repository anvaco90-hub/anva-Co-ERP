import test from 'node:test'
import assert from 'node:assert/strict'
import { expenseVoucherHtml, printExpenseVoucher } from '../src/lib/expensePrint.js'
import { deriveExpenseRow } from '../src/lib/expenseFormUtils.js'

const company = { name: 'บริษัท ทดสอบ จำกัด', taxId: '1234567890123', branch: 'สำนักงานใหญ่ (สาขา 00000)', address: '1 ถนนทดสอบ', postcode: '10110', phone: '021234567' }
const expense = {
  id: 'e1', expense_no: 'EXP-1', expense_date: '2026-12-01', status: 'รอชำระเงิน', description: 'ซื้อของเข้าไซต์',
  tax_type: 'vat_excluded', subtotal: 1000, vat_rate: 7, vat_amount: 70, total_amount: 1070, wht_rate: 3, wht_amount: 30,
  payment_method: 'transfer', projects: { project_code: 'PJ-9', project_name: 'หลังคา' },
}
const items = [
  { line_no: 1, item_name: 'สายไฟ', quantity: 2, unit: 'ม้วน', unit_price: 300, discount_percent: 0, line_total: 600, account_code: '5100' },
  { line_no: 2, item_name: 'ค่าแรง', quantity: 1, unit: 'งาน', unit_price: 400, discount_percent: 0, line_total: 400, account_code: '5200' },
]
const text = (html) => html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

test('voucher lists every item line of the expense', () => {
  const out = text(expenseVoucherHtml({ company, expense, items }))
  assert.match(out, /สายไฟ 5100 2 ม้วน 300\.00 600\.00/)
  assert.match(out, /ค่าแรง 5200 1 งาน 400\.00 400\.00/)
})

test('voucher header shows the company from the profile, document no., payee and project', () => {
  const out = text(expenseVoucherHtml({ company, expense, items, payee: 'ร้านไฟฟ้า' }))
  for (const s of ['บริษัท ทดสอบ จำกัด', '1234567890123', '1 ถนนทดสอบ 10110', 'EXP-1', 'ร้านไฟฟ้า', '[PJ-9] หลังคา', 'โอนเงิน']) assert.ok(out.includes(s), s)
})

test('net payment is the total less withholding tax, in digits and in words', () => {
  const out = text(expenseVoucherHtml({ company, expense, items }))
  assert.match(out, /ยอดรวมทั้งสิ้น 1,070\.00/)
  assert.match(out, /หัก ณ ที่จ่าย 3% 30\.00/)
  assert.match(out, /ยอดจ่ายสุทธิ 1,040\.00/)
  assert.match(out, /หนึ่งพันสี่สิบบาทถ้วน/)
})

test('an old expense without item lines prints its description as the single line', () => {
  const out = text(expenseVoucherHtml({ company, expense, items: [] }))
  assert.match(out, /1 ซื้อของเข้าไซต์ - 1 1,000\.00 1,000\.00/)
})

test('a cancelled expense is marked as cancelled with its reason', () => {
  const out = text(expenseVoucherHtml({ company, expense: { ...expense, status: 'ยกเลิก', cancel_reason: 'คีย์ซ้ำ' }, items }))
  assert.match(out, /เอกสารนี้ถูกยกเลิก: คีย์ซ้ำ/)
  assert.doesNotMatch(text(expenseVoucherHtml({ company, expense, items })), /เอกสารนี้ถูกยกเลิก/)
})

test('typed text cannot inject markup', () => {
  const html = expenseVoucherHtml({ company, expense, items: [{ ...items[0], item_name: '<img src=x onerror=alert(1)>' }] })
  assert.doesNotMatch(html, /<img/)
})

const fakeWindow = () => {
  const w = { html: '', closed: false, document: { images: [], readyState: 'complete', fonts: { load: async () => [{}] }, write: (h) => { w.html += h }, close() {} }, focus() {}, print() { w.printed = true }, close() { w.closed = true } }
  return w
}

test('print loads the item lines of that expense and writes them to the new window', async () => {
  const win = fakeWindow()
  await printExpenseVoucher({ company, expense }, { open: () => win, load: async (id) => ({ items: id === 'e1' ? items : [] }), notify: assert.fail })
  assert.match(win.html, /สายไฟ/)
  assert.equal(win.printed, true)
})

test('a failed load closes the window and tells the user instead of printing a partial voucher', async () => {
  const win = fakeWindow()
  const said = []
  await printExpenseVoucher({ company, expense }, { open: () => win, load: async () => { throw new Error('เน็ตหลุด') }, notify: (m) => said.push(m) })
  assert.equal(win.closed, true)
  assert.equal(win.html, '')
  assert.match(said[0], /เน็ตหลุด/)
})

test('a blocked pop-up is reported', async () => {
  const said = []
  await printExpenseVoucher({ company, expense }, { open: () => null, load: assert.fail, notify: (m) => said.push(m) })
  assert.match(said[0], /ป๊อปอัป/)
})

for (const [name, raw, payStatus, want] of [
  ['paid', { status: 'รอดำเนินการ' }, 'ชำระเงินแล้ว', 'จ่ายเงินแล้ว'],
  ['partly paid', { status: 'รอดำเนินการ' }, 'ชำระบางส่วน', 'ชำระบางส่วน'],
  ['unpaid', { status: 'รอดำเนินการ' }, 'รอชำระเงิน', 'รอดำเนินการ'],
  ['waiting for reimbursement', { status: 'รอดำเนินการ', reimbursement_status: 'รอคืนเงินสำรองจ่าย' }, 'ชำระเงินแล้ว', 'รอคืนเงินสำรองจ่าย'],
  ['cancelled', { status: 'ยกเลิก' }, 'ยกเลิก', 'ยกเลิก'],
]) {
  test(`the document page prints the same status word as the list: ${name}`, async () => {
    const row = { ...expense, is_legacy: false, ...raw }
    const print = async (args) => {
      const win = fakeWindow()
      await printExpenseVoucher({ company, ...args }, { open: () => win, load: async () => ({ items }), notify: assert.fail })
      return text(win.html).match(/สถานะ (\S+)/)[1]
    }
    const fromList = await print({ expense: deriveExpenseRow(row, { payStatus }) })
    const fromDocument = await print({ expense: row, payStatus })
    assert.equal(fromList, want)
    assert.equal(fromDocument, want)
  })
}
