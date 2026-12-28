import { round2 } from './tax.js'
import { previewPaymentWht } from './expensesApi.js'
import { localToday } from './dates.js'
export const PAY_STATUS_OPTIONS = [
  { value: 'รอดำเนินการ', label: 'รอดำเนินการ (รออนุมัติ)' },
  { value: 'อนุมัติแล้ว', label: 'อนุมัติแล้ว (รอโอน)' },
  { value: 'โอนจ่ายแล้ว', label: 'โอนจ่ายแล้ว' },
  { value: 'ยกเลิก', label: 'ยกเลิก' },
]

// a bill in one of these is already queued for a transfer
export const OPEN_PREP_STATUSES = ['รอดำเนินการ', 'อนุมัติแล้ว']

/** { expense_id: pay_no } of the unpaid preparations in `docs` (rows with payment_preparation_items). */
export function openPrepByExpense(docs = []) {
  const out = {}
  for (const d of docs) {
    if (!OPEN_PREP_STATUSES.includes(d.status)) continue
    for (const it of d.payment_preparation_items || []) if (it.expense_id) out[it.expense_id] = d.pay_no
  }
  return out
}

/** Same map, read fresh for these expenses. Throws when it cannot be read: a silent miss could send the money twice. */
export async function fetchOpenPreps(client, expenseIds) {
  if (!expenseIds.length) return {}
  const { data, error } = await client
    .from('payment_preparations')
    .select('pay_no, status, payment_preparation_items!inner(expense_id)')
    .in('status', OPEN_PREP_STATUSES)
    .in('payment_preparation_items.expense_id', expenseIds)
  if (error) throw new Error(`ตรวจใบเตรียมจ่ายไม่สำเร็จ ยังไม่ได้บันทึก: ${error.message}`)
  return openPrepByExpense(data || [])
}

export function generatePayDocNo(dateStr = localToday()) {
  const ym = String(dateStr || '').replace(/-/g, '').slice(0, 6) || localToday().slice(0, 7).replace('-', '')
  const rand = Math.floor(1000 + Math.random() * 9000)
  return `PAY${ym}${rand}`
}

/** Form row for an `expenses_with_payment` row; `whtPaid` = WHT on its non-cancelled payments. */
export function expensePayRow(exp, whtPaid = 0) {
  return {
    id: `exp_${exp.id}`,
    expense_id: exp.id,
    description: `${exp.expense_no || 'EXP'}: ${exp.description || ''}`.trim(),
    account_code: '2110-01',
    quantity: 1,
    unit: 'รายการ',
    unit_price: String(Number(exp.remaining_amount || 0)),
    expense: { ...exp, wht_paid: whtPaid },
  }
}

// An EXP row carries the EXP's own WHT, because pay_expense books that and ignores the form's rate
export function buildPayLine(row, { enableWht = false, whtRate = 0 } = {}) {
  const quantity = Math.max(0, Number(row.quantity) || 0)
  const unitPrice = Math.max(0, Number(row.unit_price) || 0)
  const gross = round2(quantity * unitPrice)
  const exp = row.expense
  const rate = exp ? Number(exp.wht_rate) || 0 : enableWht ? Number(whtRate) || 0 : 0
  const wht = exp
    ? previewPaymentWht({
        payAmount: gross,
        totalAmount: Number(exp.total_amount) || 0,
        whtTotal: Number(exp.wht_amount) || 0,
        whtPaidSoFar: Number(exp.wht_paid) || 0,
        paidSoFar: Number(exp.paid_amount) || 0,
      })
    : round2((gross * rate) / 100)
  return {
    quantity,
    unit_price: unitPrice,
    gross_amount: gross,
    wht_rate: rate,
    wht_amount: wht,
    net_amount: Math.max(0, round2(gross - wht)),
  }
}

// Bank fields always follow the picked payee, so one vendor's account never stays under another's name
export function vendorBankFields(v) {
  const accountNo = v?.bank_account_no || ''
  return {
    bankName: v?.bank_name || 'KBANK',
    bankAccountNo: accountNo,
    bankAccountName: accountNo ? v.bank_account_name || v.name || v.vendor_name || '' : '',
  }
}

export const UNKNOWN_PAYEE = 'ผู้ขายทั่วไป'

// A preparation has one payee and one bank account, so every imported bill must belong to that payee. '' = OK
export function payeeConflict(bills, payeeName) {
  if (!bills.length) return ''
  const names = [...new Set(bills.map((b) => b.resolved_vendor || UNKNOWN_PAYEE))]
  if (names.length > 1) return `บิลคนละผู้ขายรวมในใบเดียวไม่ได้ (${names.join(', ')})`
  const [billPayee] = names
  const payee = String(payeeName || '').trim()
  // shortcut: bills with no vendor record pass any payee, fix when CSV import carries a vendor
  if (billPayee === UNKNOWN_PAYEE || payee === billPayee.trim()) return ''
  return `บิลที่เลือกเป็นของ ${billPayee} แต่ผู้รับเงินคือ ${payee || '(ว่าง)'}`
}

/** Warning when bills in the preparation withhold on another ภ.ง.ด. form than its direct lines; '' = same form. */
export function prepWhtFormWarning(form, bills = []) {
  const other = bills.filter((b) => Number(b.wht_amount) > 0 && b.wht_form && b.wht_form !== form)
  if (!other.length) return ''
  const label = (f) => (f === 'WHT_53' ? 'ภ.ง.ด.53' : 'ภ.ง.ด.3')
  return `ผู้รับเงินรายเดียวกันควรใช้แบบเดียวกัน: ${other.map((b) => b.expense_no).join(', ')} ตั้งไว้เป็น ${label(other[0].wht_form)} แต่รายการจ่ายตรงเป็น ${label(form)}`
}

// Deletes only a still-pending preparation (items cascade). The status filter is re-checked under the row lock,
// so a payment that committed but lost its response keeps its source document. false = kept or unknown.
export async function discardUnpaidPreparation(client, id) {
  const { data, error } = await client
    .from('payment_preparations')
    .delete()
    .eq('id', id)
    .eq('status', 'รอดำเนินการ')
    .select('id')
  return !error && data?.length > 0
}

export function computePayBatchTotals(items = []) {
  let totalGross = 0
  let totalWht = 0
  let netAmount = 0
  for (const it of items) {
    const gross = Math.max(0, Number(it?.gross_amount) || 0)
    const wht = Math.max(0, Number(it?.wht_amount) || 0)
    const net = it?.net_amount !== undefined && it?.net_amount !== null
      ? Math.max(0, Number(it.net_amount) || 0)
      : round2(Math.max(0, gross - wht))
    totalGross += gross
    totalWht += wht
    netAmount += net
  }
  return {
    totalGross: round2(totalGross),
    totalWht: round2(totalWht),
    netAmount: round2(netAmount),
  }
}

export function computePayFormSummary({
  items = [],
  discountMode = 'percent', // 'percent' | 'amount'
  discountValue = 0,
  enableWht = false,
  whtRate = 3,
} = {}) {
  let subtotal = 0
  for (const it of items) {
    const qty = Math.max(0, Number(it?.quantity ?? 1) || 0)
    const price = Math.max(0, Number(it?.unit_price ?? it?.gross_amount ?? 0) || 0)
    subtotal += round2(qty * price)
  }
  subtotal = round2(subtotal)

  const rawDisc = Math.max(0, Number(discountValue) || 0)
  let discountAmount = 0
  let discountPercent = 0
  if (discountMode === 'percent') {
    discountPercent = Math.min(100, rawDisc)
    discountAmount = round2((subtotal * discountPercent) / 100)
  } else {
    discountAmount = Math.min(subtotal, round2(rawDisc))
    discountPercent = subtotal > 0 ? round2((discountAmount / subtotal) * 100) : 0
  }

  const afterDiscount = round2(Math.max(0, subtotal - discountAmount))
  const rate = enableWht ? Math.max(0, Number(whtRate) || 0) : 0
  const whtAmount = enableWht ? round2((afterDiscount * rate) / 100) : 0
  const netPayable = round2(Math.max(0, afterDiscount - whtAmount))

  return {
    subtotal,
    discountPercent,
    discountAmount,
    afterDiscount,
    whtRate: rate,
    whtAmount,
    grandTotal: afterDiscount,
    netPayable,
  }
}

export function buildBankTransferCsvRows(payDoc, items = []) {
  return items.map((it, idx) => ({
    ลำดับ: idx + 1,
    เลขที่ใบเตรียมจ่าย: payDoc?.pay_no || '',
    วันที่เตรียมจ่าย: payDoc?.pay_date || '',
    ผู้รับเงิน: it.vendor_name || payDoc?.recipient_name || '-',
    ธนาคารผู้รับ: it.bank_name || payDoc?.bank_name || '-',
    เลขที่บัญชี: it.bank_account_no || payDoc?.bank_account_no || '-',
    รายการ: it.description || '-',
    ยอดก่อนหักภาษี: round2(it.gross_amount),
    หัก_ณ_ที่จ่าย: round2(it.wht_amount),
    ยอดโอนสุทธิ: round2(it.net_amount),
  }))
}
