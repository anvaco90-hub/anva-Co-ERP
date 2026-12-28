import { formatThaiDate, thaiBahtText } from './accounting.js'
import { escHtml } from './printElement.js'
import { docHtml, infoGrid, money, row, signatures, table, td } from './printDoc.js'
import { printWhenReady } from './printFont.js'
import { isCancelledStatus } from './projectFinancials.js'
import { deriveExpenseRow } from './expenseFormUtils.js'
import { fetchExpense } from './expensesApi.js'
import { toast } from './toast.js'

const METHOD_LABEL = { transfer: 'โอนเงิน', cash: 'เงินสด', cheque: 'เช็ค', employee_advance: 'พนักงานสำรองจ่าย' }
const num = (n) => Number(n) || 0

/** One expense as a payment voucher page. `expense` is an `expenses` row with an optional `projects` embed. */
export function expenseVoucherHtml({ company, expense: e, items = [], payee, category }) {
  const subtotal = num(e.subtotal) || num(e.total_amount) - num(e.vat_amount)
  // legacy expenses have no expense_items: the description is the one line
  const lines = items.length > 0
    ? items
    : [{ item_name: e.description || '-', account_code: null, quantity: 1, unit_price: subtotal, line_total: subtotal }]
  const hasDiscount = lines.some((it) => num(it.discount_percent) > 0)
  const priceNote = items.length > 0 && e.tax_type === 'vat_included' ? ' (รวม VAT)' : ''
  const wht = num(e.wht_amount)
  const net = num(e.total_amount) - wht
  const project = e.projects ? `[${e.projects.project_code}] ${e.projects.project_name || ''}` : 'ส่วนกลางบริษัท'
  const info = [
    ['ผู้รับเงิน', payee],
    ['วันที่เอกสาร', formatThaiDate(e.expense_date)],
    ['โครงการ', project],
    ['ครบกำหนด', e.due_date && formatThaiDate(e.due_date)],
    ['หมวดค่าใช้จ่าย', category || e.expense_category],
    ['วิธีชำระ', METHOD_LABEL[e.payment_method] || e.payment_method],
    ['ใบกำกับภาษี', e.vendor_tax_invoice_no],
    ['สถานะ', e.status],
    ['รายละเอียด', items.length > 0 && e.description],
  ]
  const sums = [
    ['ยอดก่อน VAT', subtotal],
    [`VAT${num(e.vat_amount) > 0 ? ` ${num(e.vat_rate ?? 7)}%` : ''}`, e.vat_amount],
    ['ยอดรวมทั้งสิ้น', e.total_amount],
    ...(wht > 0 ? [[`หัก ณ ที่จ่าย${num(e.wht_rate) > 0 ? ` ${num(e.wht_rate)}%` : ''}`, wht]] : []),
    ['ยอดจ่ายสุทธิ', net],
  ]
  const colspan = hasDiscount ? 6 : 5

  const heads = [['#', '', '9mm'], ['รายการ'], ['รหัสบัญชี', '', '22mm'], ['จำนวน', 'r', '24mm'], [`ราคา/หน่วย${priceNote}`, 'r', '28mm'], ...(hasDiscount ? [['ส่วนลด %', 'r', '18mm']] : []), [`รวม${priceNote}`, 'r', '30mm']]
  const body = `${isCancelledStatus(e.status) ? `<div class="warn">เอกสารนี้ถูกยกเลิก${e.cancel_reason ? `: ${escHtml(e.cancel_reason)}` : ''}</div>` : ''}
  ${infoGrid(info)}
  ${table(heads, [
    ...lines.map((it, i) => row([
      td(i + 1), td(escHtml(it.item_name)), td(escHtml(it.account_code || e.account_code || '-')), td(`${num(it.quantity)} ${escHtml(it.unit)}`, 'r'), td(money(it.unit_price), 'r'),
      ...(hasDiscount ? [td(num(it.discount_percent), 'r')] : []), td(money(it.line_total), 'r'),
    ])),
    ...sums.map(([k, v], i) => row([td(k, 'r', colspan), td(money(v), 'r')], i === sums.length - 1 ? 'total' : 'sum')),
  ])}
  <div class="words">(${escHtml(thaiBahtText(net))})</div>
  ${signatures(['ผู้เบิก / ผู้บันทึก', 'ผู้ตรวจสอบ (บัญชี)', 'ผู้อนุมัติจ่าย'])}`
  return docHtml({ company, title: 'ใบสำคัญจ่าย', no: e.expense_no, body })
}

const openWindow = () => window.open('', '_blank', 'width=840,height=700')

/**
 * Prints one expense with its item lines, read fresh from the database.
 * Pass `payStatus` with a raw `expenses` row, so it prints the same status word as the list pages.
 */
export async function printExpenseVoucher({ expense, payStatus, ...rest }, { open = openWindow, load = fetchExpense, notify = toast } = {}) {
  // open before the await: a window opened after it counts as a pop-up and is blocked
  const win = open()
  if (!win) {
    notify('เบราว์เซอร์บล็อกป๊อปอัป กรุณาอนุญาตป๊อปอัปแล้วกดพิมพ์อีกครั้ง', 'error')
    return
  }
  try {
    const { items } = await load(expense.id)
    win.document.write(expenseVoucherHtml({ ...rest, expense: { ...expense, status: deriveExpenseRow(expense, { payStatus }).status }, items }))
    win.document.close()
    await printWhenReady(win)
  } catch (err) {
    win.close()
    notify(`พิมพ์ไม่สำเร็จ: ${err.message}`, 'error')
  }
}
