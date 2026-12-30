import { calculateTaxBreakdown, round2 } from './tax.js'

/**
 * Pure helpers for the BL / INV / CN create form.
 * Amount math must match sales_doc_totals in supabase/migrations/053_sales_docs_standalone.sql.
 */

export const NO_REFERENCE = 'NONE'

export function emptyItem() {
  return { item_name: '', description: '', quantity: 1, unit: '', unit_price: 0, discount_percent: 0 }
}

// qty / price are stored as numeric(…,2): total from the rounded values so it matches the stored row
export function lineTotal(item) {
  const qty = round2(Number(item?.quantity) || 0)
  const price = round2(Number(item?.unit_price) || 0)
  const disc = Number(item?.discount_percent) || 0
  return round2(qty * price * (1 - disc / 100))
}

/** Text for the confirm before saving: lines at 0 baht can be free goods or a forgotten price. '' = none. */
export function zeroPriceWarning(items = []) {
  const zero = items.map((it, i) => ({ no: i + 1, it })).filter(({ it }) => round2(Number(it.unit_price) || 0) === 0)
  if (!zero.length) return ''
  return `มี ${zero.length} รายการที่ราคาต่อหน่วยเป็น 0 บาท: ${zero.map(({ no, it }) => `${no}. ${String(it.item_name || '').trim()}`).join(', ')} ต้องการบันทึกต่อหรือไม่?`
}

export function computeDocTotals({ items = [], taxType = 'vat_excluded', vatRate = 7, discountAmount = 0, whtRate = 0 }) {
  const gross = round2(items.reduce((s, it) => s + lineTotal(it), 0))
  const raw = round2(Math.max(0, gross - (Number(discountAmount) || 0)))
  const b = calculateTaxBreakdown({ rawTotal: raw, taxType, vatRate, whtRate })
  return {
    gross,
    subtotal: b.amountBeforeVat,
    vat_amount: b.vatAmount,
    total_amount: b.totalWithVat,
    wht_amount: b.whtAmount,
    net: b.netPayable,
  }
}

const isBlank = (v) => v == null || String(v).trim() === ''
const isCashOrBank = (code) => /^11[12]0-/.test(String(code || ''))

export function validateSalesDocForm(docType, form = {}) {
  const errors = {}
  const ref = form.referenceId
  const unreferenced = ref === NO_REFERENCE

  if (docType === 'CN') {
    if (isBlank(ref) || unreferenced) errors.referenceId = 'กรุณาเลือกเอกสารอ้างอิง'
    return { ok: Object.keys(errors).length === 0, errors }
  }

  if (isBlank(ref)) errors.referenceId = 'กรุณาเลือกเอกสารอ้างอิง'
  if (isBlank(form.issueDate)) errors.issueDate = 'กรุณาระบุวันที่'
  if (docType === 'BL' && isBlank(form.dueDate)) errors.dueDate = 'กรุณาระบุวันครบกำหนด'
  if (docType === 'BL' && !isBlank(ref) && !unreferenced && isBlank(form.installmentSeq)) {
    errors.installmentSeq = 'กรุณาเลือกงวด'
  }

  if (unreferenced) {
    if (isBlank(form.customerName)) errors.customerName = 'กรุณาเลือกลูกค้า'
    if (isBlank(form.saleType)) errors.saleType = 'กรุณาเลือกประเภทงาน'
    const items = form.items || []
    if (items.length === 0) errors.items = 'ต้องมีรายการอย่างน้อย 1 รายการ'
    items.forEach((it, i) => {
      if (isBlank(it.item_name)) errors[`items.${i}.item_name`] = 'กรุณาระบุชื่อรายการ'
      if (!(round2(Number(it.quantity) || 0) > 0)) errors[`items.${i}.quantity`] = 'จำนวนต้องมากกว่า 0'
      if (Number(it.unit_price) < 0) errors[`items.${i}.unit_price`] = 'ราคาต้องไม่ติดลบ'
      const disc = Number(it.discount_percent || 0)
      if (!(disc >= 0 && disc <= 100)) errors[`items.${i}.discount_percent`] = 'ส่วนลดต้องอยู่ระหว่าง 0-100%'
    })
  }

  if (docType === 'INV') {
    if (isBlank(form.receivedDate)) errors.receivedDate = 'กรุณาระบุวันที่รับเงิน'
    if (!isCashOrBank(form.receiveAccountCode)) errors.receiveAccountCode = 'บัญชีรับเงินต้องเป็นเงินสดหรือธนาคาร'
    if (!Array.isArray(form.slipKeys) || form.slipKeys.length === 0) errors.slipKeys = 'ต้องแนบสลิปอย่างน้อย 1 ไฟล์'
  }

  return { ok: Object.keys(errors).length === 0, errors }
}

// form key -> RPC header key; only keys present in the form are emitted
const HEADER_KEYS = {
  issueDate: 'issue_date',
  customerName: 'customer_name',
  customerTaxId: 'customer_tax_id',
  customerAddress: 'customer_address',
  customerBranch: 'customer_branch',
  customerId: 'customer_id',
  contactId: 'contact_id',
  projectId: 'project_id',
  saleType: 'sale_type',
  taxType: 'tax_type',
  vatRate: 'vat_rate',
  whtRate: 'wht_rate',
  discountAmount: 'discount_amount',
  notes: 'notes',
}
const BL_ONLY = { dueDate: 'due_date', vatPoint: 'vat_point' }
const INV_ONLY = { receivedDate: 'received_date' }

/** Header jsonb for create_billing_note / create_cash_tax_receipt. Blank strings become null. */
export function buildDocHeader(docType, form = {}) {
  const map = { ...HEADER_KEYS, ...(docType === 'BL' ? BL_ONLY : docType === 'INV' ? INV_ONLY : {}) }
  const header = {}
  for (const [from, to] of Object.entries(map)) {
    if (!(from in form)) continue
    const v = form[from]
    header[to] = typeof v === 'string' && v.trim() === '' ? null : v
  }
  return header
}

// what each doc type references: BL -> QT, INV -> BL, CN -> INV
const REF_NO_KEY = { BL: 'quotation_no', INV: 'invoice_no', CN: 'receipt_no' }
const fmtBaht = (n) => Number(n || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export function referenceOptions(docType, candidates = []) {
  const noKey = REF_NO_KEY[docType]
  const options = candidates.map((c) => {
    const amount = c.total_amount ?? c.grand_total
    return {
      value: c.id,
      badge: c[noKey],
      label: [c[noKey], c.customer_name || c._party, amount != null ? `${fmtBaht(amount)} บาท` : ''].filter(Boolean).join(' · '),
      subLabel: [c.issue_date, c.status].filter(Boolean).join(' · '),
      keywords: `${c[noKey] || ''} ${c.customer_name || ''} ${c._party || ''}`,
    }
  })
  if (docType === 'CN') return options
  return [
    {
      value: NO_REFERENCE,
      badge: 'ออกตรง',
      label: 'ไม่อ้างอิง (ออกตรง)',
      subLabel: 'กรอกลูกค้าและรายการเอง',
      keywords: 'ออกตรง ไม่อ้างอิง direct none',
    },
    ...options,
  ]
}
