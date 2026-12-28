import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PRINT_FONT_HEAD } from '../src/lib/printFont.js'
import { NEUTRAL_CSS } from '../src/lib/printElement.js'
import { expenseVoucherHtml } from '../src/lib/expensePrint.js'
import {
  assetPurchaseHtml, assetReportHtml, expenseListHtml, payslipHtml, paymentVoucherHtml, poListHtml, prListHtml, purchaseFlowHtml, staffRosterHtml,
} from '../src/lib/documentPrints.js'

const company = { name: 'บริษัท ทดสอบ จำกัด', taxId: '1234567890123', branch: 'สำนักงานใหญ่', address: '1 ถนนทดสอบ', postcode: '10110', phone: '' }
const today = '2026-12-28'
const X = '<script>x</script>'
const text = (html) => html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

const entry = { emp_name: `สมชาย${X}`, run_code: 'RUN-1', pay_period_start: '2026-12-01', pay_period_end: '2026-12-31', pay_date: '2026-12-30', pay_type: 'salary', base_salary: 20000, ot_amount: 500, ot_hours: 3, gross_pay: 20500, ssf_employee: 875, wht_amount: 100, dept_report_deduction: 5, net_pay: 19520 }
const pos = [
  { po_no: 'PO-1', order_date: '2026-12-02', custom_vendor_name: `ร้าน A${X}`, status: 'open', expected_delivery_date: '2026-12-20', vat_type: 'no_vat', subtotal: 100, total_amount: 100, projects: { project_code: 'PJ-1', project_name: 'หลังคา' }, purchase_order_items: [{ quantity: 1, unit_price: 100 }] },
  { po_no: 'PO-2', order_date: '2026-12-03', vendors: { vendor_name: 'ร้าน B' }, status: 'cancelled', vat_type: 'no_vat', subtotal: 50, total_amount: 50, purchase_order_items: [{ quantity: 1, unit_price: 50 }] },
]
const prs = [{ pr_no: 'PR-1', request_date: '2026-12-01', status: 'pending', custom_project_name: `งาน${X}`, purchase_requisition_items: [{}, {}] }]
const expenses = [
  { expense_no: 'EXP-1', expense_date: '2026-12-01', description: `ซื้อของ${X}`, categoryLabel: 'ค่าเช่า', payee: 'ร้าน A', scope: 'ส่วนกลางบริษัท', subtotal: 1000, vat_amount: 70, total_amount: 1070 },
  { expense_no: 'EXP-2', expense_date: '2026-12-02', description: 'น้ำมัน', categoryLabel: 'เดินทาง', payee: 'ปั๊ม', scope: '[PJ-1] หลังคา', subtotal: 200, vat_amount: 14, total_amount: 214 },
]
const payDoc = { pay_no: 'PAY-1', pay_date: '2026-12-05', mode: 'bill', batch_scope: 'multi_vendor', recipient_name: `ผู้รับ${X}`, bank_name: 'กสิกรไทย', bank_account_no: '111', status: 'รอดำเนินการ', prepared_by: 'ก', requested_by: 'ข', approvers: ['ค', 'ง'], total_gross: 1070, total_wht: 30, net_amount: 1040, payment_preparation_items: [{ description: 'บิล 1', account_code: '2100', vendor_name: 'ร้าน A', gross_amount: 1070, wht_amount: 30, net_amount: 1040 }] }
const asset = { asset_code: 'FA-1', asset_name: `รถ${X}`, category: 'ยานพาหนะ', purchase_date: '2026-01-01', cost: 100000, vendor_name: 'ร้าน A', useful_life_years: 5, depreciation_rate: 20, salvage_value: 1 }
const calc = { cost: 100000, broughtForward: 10000, openingNbv: 90000, periodDepreciation: 1500, netBookValue: 88500, activeDays: 31 }
const purchase = {
  expenseDate: '2026-12-01', dueDate: '2026-12-31', creditDays: 30, vendor: { name: `ร้าน A${X}`, address: '9 ถนน', postalCode: '10110', taxId: '999', branchNo: '00000' }, project: 'PJ-1 - หลังคา', refDocNo: 'REF-1', description: 'ซื้อคอม', notes: 'ส่งด่วน',
  items: [{ description: 'โน้ตบุ๊ก', category_name: 'คอมพิวเตอร์', quantity: 2, unit: 'เครื่อง', unit_price: 1000, discount_pct: 10 }, { description: '', unit_price: '' }], priceType: 'exclude_vat',
  totals: { subtotal: 1800, vatAmount: 126, totalAmount: 1926, whtRate: 3, whtAmount: 54, netPayable: 1872 },
}

const DOCS = {
  payslip: payslipHtml({ company, entry, employee: { emp_code: 'E1', bank_name: 'กสิกรไทย', bank_account_no: '222' }, today }),
  roster: staffRosterHtml({ company, employees: [{ emp_code: 'E1', full_name: `สมชาย${X}`, department: 'บัญชี', position: 'พนักงาน', start_date: '2026-01-05', phone: '081', salary: 20000 }], showSalary: true, today }),
  expenses: expenseListHtml({ company, title: 'รายงานค่าใช้จ่ายโครงการ', rows: expenses, column: { label: 'โครงการ', key: 'scope' }, criteria: [['ช่วงเวลา', 'ธ.ค. 2569']], today }),
  payment: paymentVoucherHtml({ company, doc: payDoc }),
  asset: assetReportHtml({ company, asset, calc, statusLabel: 'ใช้งาน', monthsUsed: 12, periodStart: '2026-12-01', periodEnd: '2026-12-31', today }),
  purchase: assetPurchaseHtml({ company, ...purchase, today }),
  poList: poListHtml({ company, rows: pos, today }),
  prList: prListHtml({ company, rows: prs, today }),
  flow: purchaseFlowHtml({ company, rows: [{ pr: prs[0], linkedPos: pos }, { pr: null, linkedPos: [pos[0]] }], today }),
  voucher: expenseVoucherHtml({ company, expense: { expense_no: 'EXP-1', status: 'ยกเลิก', description: X } }),
}

for (const [name, html] of Object.entries(DOCS)) {
  test(`${name}: company header, print font, page numbers, black and grey only, escaped, no blanks from missing data`, () => {
    const out = text(html)
    assert.ok(out.includes('บริษัท ทดสอบ จำกัด') && out.includes('1 ถนนทดสอบ 10110') && out.includes('1234567890123'))
    assert.ok(html.includes(PRINT_FONT_HEAD))
    assert.match(html, /counter\(page\)[^}]*counter\(pages\)/)
    const tinted = (html.match(/#[0-9a-f]{3,6}\b/gi) || []).filter((c) => new Set(c.length === 4 ? c.slice(1) : c.slice(1).match(/../g)).size > 1)
    assert.deepEqual(tinted, [])
    assert.doesNotMatch(html, /<script>/)
    assert.doesNotMatch(out, /NaN|undefined|null|Infinity/)
  })
}

test('payslip: earnings, deductions and net pay in digits and words', () => {
  const out = text(DOCS.payslip)
  assert.match(out, /เงินเดือนประจำ 20,000\.00.*รวมรายได้ 20,500\.00.*ประกันสังคม \(5%\) 875\.00.*กรมรายงาน 5\.00.*รวมรายการหัก 980\.00.*19,520\.00/)
  assert.match(out, /หนึ่งหมื่นเก้าพันห้าร้อยยี่สิบบาทถ้วน/)
})

test('staff roster hides salaries from people who may not see them', () => {
  assert.match(text(DOCS.roster), /20,000\.00/)
  const hidden = text(staffRosterHtml({ company, employees: [{ emp_code: 'E1', full_name: 'ก', salary: 20000 }], showSalary: false, today }))
  assert.doesNotMatch(hidden, /20,000|เงินเดือน/)
})

test('expense list totals every row and shows the chosen column', () => {
  const out = text(DOCS.expenses)
  assert.match(out, /รวม 2 รายการ 1,200\.00 84\.00 1,284\.00/)
  assert.ok(out.includes('[PJ-1] หลังคา'))
  assert.match(text(expenseListHtml({ company, title: 'x', rows: [], column: { label: 'หมวด', key: 'categoryLabel' }, today })), /ไม่มีรายการ/)
})

test('payment voucher: payee, bank, line, net in words and the approvers', () => {
  const out = text(DOCS.payment)
  assert.match(out, /PAY-1.*กสิกรไทย 111.*บิล 1.*1,070\.00 30\.00 1,040\.00/)
  assert.match(out, /หนึ่งพันสี่สิบบาทถ้วน/)
  assert.match(out, /ค, ง/)
})

test('a cancelled payment voucher says so', () => {
  assert.match(text(paymentVoucherHtml({ company, doc: { ...payDoc, status: 'ยกเลิก' } })), /เอกสารนี้ถูกยกเลิก/)
  assert.doesNotMatch(text(DOCS.payment), /เอกสารนี้ถูกยกเลิก/)
})

test('asset report runs from cost to net book value', () => {
  assert.match(text(DOCS.asset), /ราคาซื้อ 100,000\.00.*สะสมยกมา 10,000\.00.*บัญชียกมา 90,000\.00.*ของงวด \(31 วัน\) 1,500\.00.*สิ้นงวด 88,500\.00/)
})

test('asset purchase prints as a document, marked as not saved, without blank lines', () => {
  const out = text(DOCS.purchase)
  assert.match(out, /ยังไม่ได้บันทึก/)
  assert.match(out, /1 โน้ตบุ๊ก คอมพิวเตอร์ 2 เครื่อง 1,000\.00 10% 1,800\.00 ยอดก่อน VAT/)
  assert.match(out, /หัก ณ ที่จ่าย 3% 54\.00.*ยอดจ่ายสุทธิ 1,872\.00/)
  assert.doesNotMatch(DOCS.purchase, /<input|<button|<select/)
})

test('PO list: every row, status in words, cancelled orders left out of the total', () => {
  const out = text(DOCS.poList)
  assert.match(out, /PO-1.*รอรับของ.*PO-2.*ยกเลิก/)
  assert.match(out, /รวม 1 ใบ[^0-9]*100\.00/)
})

test('PR list and purchase flow name their documents', () => {
  assert.match(text(DOCS.prList), /PR-1 01 ธ\.ค\. 2569 .*2 รอสั่งซื้อ/)
  assert.match(text(DOCS.flow), /PR-1.*PO-1.*PO-2.*ไม่มี PR.*PO-1/)
})

const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.jsx$/.test(e.name) ? [join(dir, e.name)] : []))
const all = files('src').map((p) => [p, readFileSync(p, 'utf8')])

test('no page prints a dialog, a form or an on-screen table as it is', () => {
  assert.deepEqual(all.filter(([, s]) => /printElement\([^)]*(closest|querySelector)/.test(s)).map(([p]) => p), [])
})

test('print pages are built in lib, not inside a screen', () => {
  assert.deepEqual(all.filter(([, s]) => /<html/i.test(s)).map(([p]) => p), [])
})

test('every tinted class used by a component that prints itself is made neutral on paper', () => {
  const used = new Set(all.filter(([, s]) => /printElement\(/.test(s)).flatMap(([, s]) => [...s.matchAll(/\b(text|bg|border)-([a-z]+)-\d{2,3}\b/g)].map((m) => `${m[1]}-${m[2]}-`)))
  const missing = [...used].filter((c) => !/-(slate|neutral|gray|steel|zinc)-$/.test(c) && !NEUTRAL_CSS.includes(`[class*="${c}"]`))
  assert.deepEqual(missing, [])
})

test('staff roster shows each photo, and an empty cell for staff without one', () => {
  const html = staffRosterHtml({ company, employees: [{ emp_code: 'E1', full_name: 'ก', photo: 'https://x/y?a=1&b="2' }, { emp_code: 'E2', full_name: 'ข' }], today })
  assert.equal((html.match(/<img/g) || []).length, 1)
  assert.ok(html.includes('src="https://x/y?a=1&amp;b=&quot;2"'))
})
