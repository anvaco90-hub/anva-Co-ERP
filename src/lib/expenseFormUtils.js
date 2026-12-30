import { round2 } from './tax.js'
import { whtFormOf } from './contactsUtils.js'
export const EXPENSE_STATUS_OPTIONS = [
  { value: 'รอชำระเงิน', label: 'รอชำระเงิน' },
  { value: 'รอคืนเงินสำรองจ่าย', label: 'รอคืนเงินสำรองจ่าย' },
  { value: 'จ่ายเงินแล้ว', label: 'จ่ายเงินแล้ว' },
  { value: 'ยกเลิก', label: 'ยกเลิก' },
]

export const EXPENSE_PRICE_TYPES = [
  { value: 'exclude_vat', label: 'ไม่รวมภาษี (Exclude VAT)' },
  { value: 'include_vat', label: 'รวมภาษีแล้ว (Include VAT)' },
  { value: 'no_vat', label: 'ไม่มีภาษี (No VAT)' },
]

/**
 * Compute due date (YYYY-MM-DD) by adding creditDays to issueDate.
 */
export function calcDueDateFromCredit(issueDate, creditDays = 0) {
  if (!issueDate) return ''
  const base = new Date(`${String(issueDate).slice(0, 10)}T00:00:00Z`)
  if (Number.isNaN(base.getTime())) return ''
  const days = Math.max(0, Math.round(Number(creditDays) || 0))
  base.setUTCDate(base.getUTCDate() + days)
  return base.toISOString().slice(0, 10)
}

/**
 * Determine WHT form type (ภ.ง.ด.53 for juristic person vs ภ.ง.ด.3 for natural person).
 */
export function detectWhtFormType(vendorName = '', entityType = '', taxId = '') {
  return whtFormOf({ name: vendorName, taxId, entityType }) === 'WHT_53' ? 'ภ.ง.ด.53' : 'ภ.ง.ด.3'
}

/**
 * Calculate line total after percentage discount.
 */
export function calcExpenseLineTotal(item) {
  const qty = Math.max(0, Number(item?.quantity) || 0)
  const unitPrice = Math.max(0, Number(item?.unit_price) || 0)
  const discPct = Math.min(100, Math.max(0, Number(item?.discount_pct) || 0))
  const gross = qty * unitPrice
  const net = gross * (1 - discPct / 100)
  return round2(net)
}

/**
 * Compute EXP header totals from multi-line items, priceType, VAT, and WHT.
 * WHT is always calculated on the pre-VAT base (subtotal).
 */
export function computeExpenseTotals({
  items = [],
  priceType = 'exclude_vat',
  vatEnabled = true,
  vatRate = 7,
  vatOverride = null,
  whtEnabled = false,
  whtRate = 0,
} = {}) {
  const lineTotals = items.map((it) => calcExpenseLineTotal(it))
  const rawSum = round2(lineTotals.reduce((s, v) => s + v, 0))
  const totalDiscount = round2(
    items.reduce((s, it) => {
      const qty = Math.max(0, Number(it?.quantity) || 0)
      const unitPrice = Math.max(0, Number(it?.unit_price) || 0)
      const discPct = Math.min(100, Math.max(0, Number(it?.discount_pct) || 0))
      return s + qty * unitPrice * (discPct / 100)
    }, 0)
  )

  const rate = vatEnabled && priceType !== 'no_vat' ? Math.max(0, Number(vatRate) || 0) : 0
  const typedVat = vatOverride !== null && vatOverride !== '' && !Number.isNaN(Number(vatOverride))
    ? round2(Math.max(0, Number(vatOverride)))
    : null
  let subtotal = rawSum
  let vatAmount = 0

  if (priceType === 'no_vat' || !vatEnabled || rate === 0) {
    subtotal = rawSum
    vatAmount = 0
  } else if (priceType === 'include_vat') {
    // the typed prices are the gross: a typed VAT moves the base, not the total (096)
    vatAmount = typedVat ?? round2(rawSum - round2(rawSum / (1 + rate / 100)))
    subtotal = round2(rawSum - vatAmount)
  } else {
    subtotal = rawSum
    vatAmount = typedVat ?? round2(subtotal * (rate / 100))
  }

  const totalAmount = round2(subtotal + vatAmount)
  const effectiveWhtRate = whtEnabled ? Math.max(0, Number(whtRate) || 0) : 0
  const whtAmount = effectiveWhtRate > 0 ? round2(subtotal * (effectiveWhtRate / 100)) : 0
  const netPayable = round2(Math.max(0, totalAmount - whtAmount))

  return {
    lineTotals,
    rawSum,
    totalDiscount,
    subtotal,
    vatRate: rate,
    vatAmount,
    totalAmount,
    whtRate: effectiveWhtRate,
    whtAmount,
    netPayable,
  }
}

/** Apply a hand-adjusted VAT to computeDocTotals output; same rule as expense_vat_override (096). */
export function applyDocVatOverride(totals, vat, taxType, whtRate = 0) {
  const vatAmount = round2(Number(vat) || 0)
  const included = taxType === 'vat_included'
  const subtotal = included ? round2(totals.total_amount - vatAmount) : totals.subtotal
  const total = included ? totals.total_amount : round2(totals.subtotal + vatAmount)
  const wht = round2(subtotal * (Number(whtRate) || 0) / 100)
  return { ...totals, subtotal, vat_amount: vatAmount, total_amount: total, wht_amount: wht, net: round2(total - wht) }
}

/**
 * สรุปยอดค่าใช้จ่ายสำหรับฝ่ายบัญชี (แยก VAT, WHT, สถานะจ่าย, COGS/OPEX/CAPEX, แหล่งเงิน และ GL)
 * ตัดรายการที่สถานะ 'ยกเลิก' ออกจากการคำนวณ
 */
export function computeExpensesAccountingSummary(rows = [], payStatusById = {}) {
  const summary = {
    activeCount: 0,
    cancelledCount: 0,
    subtotalTotal: 0,
    vatTotal: 0,
    whtTotal: 0,
    wht3Total: 0,
    wht53Total: 0,
    grossTotal: 0,
    netPayableTotal: 0,
    paidTotal: 0,
    paidCount: 0,
    pendingApTotal: 0,
    pendingApCount: 0,
    pendingReimburseTotal: 0,
    pendingReimburseCount: 0,
    projectTotal: 0,
    projectCount: 0,
    opexTotal: 0,
    opexCount: 0,
    assetTotal: 0,
    assetCount: 0,
    kbankTotal: 0,
    scbTotal: 0,
    advanceTotal: 0,
    glApprovedCount: 0,
    glApprovedTotal: 0,
    glPendingCount: 0,
    glPendingTotal: 0,
  }

  for (const row of rows || []) {
    if (!row) continue
    if (row.status === 'ยกเลิก') {
      summary.cancelledCount += 1
      continue
    }

    summary.activeCount += 1
    const total = round2(Number(row.total_amount || 0))
    const vat = round2(Number(row.vat_amount || 0))
    const sub = row.subtotal !== undefined && row.subtotal !== null
      ? round2(Number(row.subtotal || 0))
      : round2(Math.max(0, total - vat))
    const wht = round2(Number(row.wht_amount || 0))
    const net = round2(Math.max(0, total - wht))

    summary.subtotalTotal = round2(summary.subtotalTotal + sub)
    summary.vatTotal = round2(summary.vatTotal + vat)
    summary.whtTotal = round2(summary.whtTotal + wht)
    summary.grossTotal = round2(summary.grossTotal + total)
    summary.netPayableTotal = round2(summary.netPayableTotal + net)

    if (wht > 0) {
      const form =
        row.wht_form === 'WHT_3'
          ? 'ภ.ง.ด.3'
          : row.wht_form === 'WHT_53'
            ? 'ภ.ง.ด.53'
            : detectWhtFormType(row.vendors?.vendor_name || row.vendor_name || '', '', row.vendors?.tax_id)
      if (form === 'ภ.ง.ด.3') {
        summary.wht3Total = round2(summary.wht3Total + wht)
      } else {
        summary.wht53Total = round2(summary.wht53Total + wht)
      }
    }

    const isPaid = row.status === 'จ่ายเงินแล้ว' || payStatusById[row.id] === 'ชำระเงินแล้ว'
    const isReimb = row.status === 'รอคืนเงินสำรองจ่าย' || row.reimbursement_status === 'รอคืนเงินสำรองจ่าย'

    // before isPaid: an advance settles the bill (pay_status = paid) while the employee is still owed
    if (isReimb) {
      const owed = reimburseOwed(row)
      summary.pendingReimburseCount += 1
      summary.pendingReimburseTotal = round2(summary.pendingReimburseTotal + owed)
      if (row.advanceOwed !== undefined) {
        // the company's own payments, and what the vendor is still owed
        summary.paidTotal = round2(summary.paidTotal + Math.max(0, row.cashPaid - owed))
        const rest = round2(net - row.cashPaid)
        if (rest > 0 && !isPaid) {
          summary.pendingApCount += 1
          summary.pendingApTotal = round2(summary.pendingApTotal + rest)
        }
      }
    } else if (isPaid) {
      summary.paidCount += 1
      summary.paidTotal = round2(summary.paidTotal + net)
    } else {
      const cash = row.cashPaid || 0 // partial payments: only the rest is still owed
      summary.paidTotal = round2(summary.paidTotal + cash)
      summary.pendingApCount += 1
      summary.pendingApTotal = round2(summary.pendingApTotal + Math.max(0, net - cash))
    }

    if (row.is_asset) {
      summary.assetCount += 1
      summary.assetTotal = round2(summary.assetTotal + total)
    } else if (row.project_id) {
      summary.projectCount += 1
      summary.projectTotal = round2(summary.projectTotal + total)
    } else {
      summary.opexCount += 1
      summary.opexTotal = round2(summary.opexTotal + total)
    }

    if (row.payment_source === 'advance_payment' && row.advanceOwed === undefined) {
      summary.advanceTotal = round2(summary.advanceTotal + total) // no payment data
    } else if (row.bankPaid) {
      // one bill can be paid partly by the company and partly by an employee
      summary.advanceTotal = round2(summary.advanceTotal + (row.advanceOwed || 0))
      summary.scbTotal = round2(summary.scbTotal + (row.bankPaid['1110-03'] || 0))
      summary.kbankTotal = round2(summary.kbankTotal + (row.bankPaid['1110-02'] || 0))
    } else if (row.company_bank_account === '1110-03') {
      summary.scbTotal = round2(summary.scbTotal + net)
    } else {
      summary.kbankTotal = round2(summary.kbankTotal + net)
    }

    if (row.accounting_status === 'อนุมัติแล้ว') {
      summary.glApprovedCount += 1
      summary.glApprovedTotal = round2(summary.glApprovedTotal + total)
    } else {
      summary.glPendingCount += 1
      summary.glPendingTotal = round2(summary.glPendingTotal + total)
    }
  }

  return summary
}

/**
 * สร้างแถวข้อมูลสำหรับส่งออกรายงานบัญชีค่าใช้จ่าย (CSV / Excel)
 */
export function buildExpensesAccountingCsvRows(rows = []) {
  return (rows || []).map((row) => {
    const total = round2(Number(row.total_amount || 0))
    const vat = round2(Number(row.vat_amount || 0))
    const sub = row.subtotal !== undefined && row.subtotal !== null
      ? round2(Number(row.subtotal || 0))
      : round2(Math.max(0, total - vat))
    const wht = round2(Number(row.wht_amount || 0))
    const net = round2(Math.max(0, total - wht))
    return {
      เลขที่เอกสาร: row.expense_no || '',
      วันที่: row.expense_date || '',
      เลขที่ใบกำกับภาษี: row.vendor_tax_invoice_no || '',
      คู่ค้า: row.vendors?.vendor_name || row.vendor_name || 'คู่ค้าทั่วไป',
      รายละเอียด: row.description || '',
      โครงการ: row.projects?.project_code ? `[${row.projects.project_code}] ${row.projects.project_name || ''}` : 'ส่วนกลาง / OPEX',
      ประเภท: row.is_asset ? 'สินทรัพย์ถาวร' : row.project_id ? 'ต้นทุนโครงการ' : 'ค่าใช้จ่ายสำนักงาน',
      แหล่งเงิน: row.payment_source === 'advance_payment'
        ? `สำรองจ่าย: ${row.advance_payer_name || ''}`
        : row.fundingLabel || `โอน: ${row.company_bank_account === '1110-03' ? 'SCB' : 'KBANK'}`,
      ยอดก่อนVAT: sub,
      ภาษีซื้อVAT: vat,
      หักณที่จ่ายWHT: wht,
      ยอดรวม: total,
      ยอดจ่ายสุทธิ: net,
      สถานะธุรกิจ: row.status || '',
      สถานะบัญชีGL: row.accounting_status || 'รอดำเนินการ',
    }
  })
}

const BANK_SHORT = { '1110-02': 'KBANK', '1110-03': 'SCB' }

/**
 * Values the expense list shows, taken from their real source: RPC docs (is_legacy=false) never
 * maintain status or company_bank_account. payments = null means they could not be loaded.
 */
export function deriveExpenseRow(row, { payStatus, payments = [], vendors = [] } = {}) {
  const vendor =
    vendors.find((v) => row.contact_id && v.contactId === row.contact_id) ||
    vendors.find((v) => row.vendor_id && v.legacyVendorId === row.vendor_id)
  const live = (payments || []).filter((p) => p.status !== 'cancelled')
  const slip = live.find((p) => p.payment_stage === 'advance_reimburse' && p.slip_keys?.[0])
  const out = {
    ...row,
    vendors: vendor ? { vendor_name: vendor.vendor_name } : row.vendors || null,
    reimbursement_slip_url: slip?.slip_keys[0] || row.reimbursement_slip_url || null,
  }
  if (row.is_legacy !== false) {
    out.fundingLabel = `โอน: ${row.company_bank_account === '1110-03' ? 'SCB' : 'KBANK'}`
    return out
  }

  if (row.status === 'รอดำเนินการ' || row.status === 'รอชำระเงิน') {
    if (row.reimbursement_status === 'รอคืนเงินสำรองจ่าย') out.status = 'รอคืนเงินสำรองจ่าย'
    else if (payStatus === 'ชำระเงินแล้ว') out.status = 'จ่ายเงินแล้ว'
    else if (payStatus === 'ชำระบางส่วน') out.status = 'ชำระบางส่วน' // view label, display only: set_expense_status rejects it
    // create_expense stores 'รอดำเนินการ'; the payable is already booked, so it is waiting for payment.
    // An unknown payStatus (failed read) keeps the stored word: it may be paid.
    else if (payStatus === 'รอชำระเงิน') out.status = 'รอชำระเงิน'
  }

  const paid = live.filter((p) => ['EXP', 'PO'].includes(p.document_type) && p.payment_stage !== 'advance_reimburse')
  out.paySlipKeys = paid.flatMap((p) => p.slip_keys || [])
  // same rows reimburse_expense_advance (168) sums; undefined = payments could not be loaded
  if (payments) {
    out.advanceOwed = round2(paid.filter((p) => p.document_type === 'EXP' && p.payment_method === 'employee_advance')
      .reduce((s, p) => s + (Number(p.amount_paid) || 0), 0))
  }
  out.cashPaid = 0
  out.bankPaid = {}
  for (const p of paid) {
    const amount = Number(p.amount_paid) || 0
    out.cashPaid = round2(out.cashPaid + amount)
    if (p.company_bank_account) {
      out.bankPaid[p.company_bank_account] = round2((out.bankPaid[p.company_bank_account] || 0) + amount)
    }
  }
  const banks = Object.keys(out.bankPaid).sort()
  if (!payments) out.fundingLabel = '-'
  else if (banks.length) out.fundingLabel = `โอน: ${banks.map((c) => BANK_SHORT[c] || c).join(', ')}`
  else if (!paid.length) out.fundingLabel = 'ยังไม่จ่าย'
  else out.fundingLabel = paid.some((p) => p.payment_method === 'cash') ? 'เงินสด' : 'จ่ายแล้ว'
  return out
}

/** What the employee gets back. Falls back to the document total for rows without payment data. */
export const reimburseOwed = (row) => Number(row.advanceOwed ?? row.total_amount) || 0

export const isReimbursable = (row) =>
  row.is_legacy === false && row.status !== 'ยกเลิก' &&
  (row.status === 'รอคืนเงินสำรองจ่าย' || row.reimbursement_status === 'รอคืนเงินสำรองจ่าย')

// these own a journal or a PO: status changes only through the RPCs
export const isRpcDoc = (row) => row.is_legacy === false && Boolean(row.journal_entry_id || row.po_id)

// สีป้ายสถานะค่าใช้จ่าย (ค่า = โทนของ StatusBadge) ใช้ร่วมกันทุกหน้า
export const EXPENSE_STATUS_TONE = {
  'รอดำเนินการ': 'draft',
  'รอชำระเงิน': 'warning',
  'ชำระบางส่วน': 'progress',
  'รอคืนเงินสำรองจ่าย': 'warning',
  'จ่ายเงินแล้ว': 'success',
  'ยกเลิก': 'danger',
}

// the statuses a user can pick; `hint` set = greyed out, with the reason
export function expenseStatusOptionsFor(row, payStatus) {
  if (!isRpcDoc(row) || row.status === 'ยกเลิก') return [] // old-style docs are view-only
  const paid = payStatus === 'ชำระเงินแล้ว' || payStatus === 'ชำระบางส่วน'
  const full = payStatus === 'ชำระเงินแล้ว'
  const owed = row.reimbursement_status === 'รอคืนเงินสำรองจ่าย'
  const repaid = row.reimbursement_status === 'คืนเงินแล้ว'
  const hintFor = {
    'รอชำระเงิน': row.po_id && paid && 'ย้อนการจ่ายผ่าน PO',
    'รอคืนเงินสำรองจ่าย': row.po_id ? 'จ่ายเงินผ่าน PO' : full && !owed && !repaid && 'ย้อนการจ่ายก่อน',
    'จ่ายเงินแล้ว': row.po_id && 'จ่ายเงินผ่าน PO',
  }
  return EXPENSE_STATUS_OPTIONS.map((o) => ({ ...o, hint: hintFor[o.value] || '' }))
}

// what picking `target` in the status menu does
export function expenseStatusAction(row, payStatus, target) {
  const paid = payStatus === 'ชำระเงินแล้ว' || payStatus === 'ชำระบางส่วน'
  if (target === 'จ่ายเงินแล้ว') return row.reimbursement_status === 'รอคืนเงินสำรองจ่าย' ? 'reimburse' : 'pay'
  if (target === 'รอคืนเงินสำรองจ่าย') return row.reimbursement_status === 'คืนเงินแล้ว' ? 'revert' : 'advance'
  if (paid && !row.po_id) return 'revert' // cancels payments, so it needs a reason
  return target === 'ยกเลิก' ? 'cancel' : 'label'
}

const isRealDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v)

// CSV นำเข้าบิล: วันที่,รายละเอียด,รหัสบัญชี,ยอดก่อนVAT,VAT(0|7),เลขใบกำกับภาษี
// แถวที่ผิดคืน { line, error } ไม่เดาค่าแทน เพราะแต่ละแถวลงบัญชีจริงผ่าน create_expense
export function parseBillCsv(text) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  if (/^"?(วันที่|date)/i.test(lines[0] || '')) lines.shift()
  return lines.map((line) => {
    const cells = line.split(',').map((c) => c.trim())
    const [date, desc, accountCode, subRaw, vatRaw, taxInvoiceNo = ''] = cells
    const amount = Number(subRaw)
    let error = ''
    if (cells.length < 5 || cells.length > 6) error = 'จำนวนคอลัมน์ไม่ถูกต้อง (ห้ามมีลูกน้ำในรายละเอียดหรือยอดเงิน)'
    else if (!isRealDate(date)) error = 'วันที่ต้องเป็น YYYY-MM-DD'
    else if (!(amount > 0)) error = 'ยอดก่อน VAT ต้องเป็นตัวเลขมากกว่า 0'
    else if (vatRaw !== '0' && vatRaw !== '7') error = 'VAT ต้องเป็น 0 หรือ 7'
    else if (vatRaw === '7' && !taxInvoiceNo) error = 'VAT 7% ต้องระบุเลขใบกำกับภาษี'
    if (error) return { line, error }
    const description = desc || 'นำเข้าจากบิล/ใบเสร็จ'
    return {
      line,
      header: {
        expense_date: date,
        due_date: date,
        description,
        tax_type: vatRaw === '7' ? 'vat_excluded' : 'vat_exempt',
        vat_rate: Number(vatRaw),
        vendor_tax_invoice_no: taxInvoiceNo,
      },
      items: [{ item_name: description, quantity: 1, unit_price: amount, account_code: accountCode }],
    }
  })
}

// accounts create_expense accepts: active expense accounts, plus fixed assets (15xx, not accumulated depreciation)
export function pickExpenseAccounts(rows = []) {
  return rows
    .filter((a) => {
      const type = String(a.account_type || '')
      const category = a.account_category ?? type.charAt(0).toUpperCase() + type.slice(1).toLowerCase()
      if (!a.is_active) return false
      if (category === 'Expense') return true
      return category === 'Asset' && a.account_code.startsWith('15') && a.account_code !== '1590-01'
    })
    .map((a) => ({ code: a.account_code, name: a.account_name_th }))
}

// a category may point at an account the chart does not have: book it as other expense
export const resolveExpenseAccount = (code, accounts) =>
  !accounts.length || accounts.some((a) => a.code === code) ? code : '5270-01' // empty = chart not loaded
