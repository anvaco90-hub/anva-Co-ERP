import { round2 } from './tax.js'
import { detectWhtFormType } from './expenseFormUtils.js'
import { normalizeName, normalizeTaxId } from './contactsUtils.js'

// the ก forms are the annual ones; tax_records.tax_type holds the id
export const WHT_FORMS = [
  { id: 'WHT_1', label: 'ภ.ง.ด.1' },
  { id: 'WHT_1K', label: 'ภ.ง.ด.1ก' },
  { id: 'WHT_2', label: 'ภ.ง.ด.2' },
  { id: 'WHT_2K', label: 'ภ.ง.ด.2ก' },
  { id: 'WHT_3', label: 'ภ.ง.ด.3' },
  { id: 'WHT_3K', label: 'ภ.ง.ด.3ก' },
  { id: 'WHT_53', label: 'ภ.ง.ด.53' },
]

export const WHT_INCOME_TYPES = [
  { code: '40_2_SERVICE', label: 'ค่าบริการ / ค่าจ้างทำของ', defaultRate: 3 },
  { code: '40_8_TRANSPORT', label: 'ค่าขนส่ง / ค่าเบี้ยประกันวินาศภัย', defaultRate: 1 },
  { code: '40_8_AD', label: 'ค่าโฆษณา', defaultRate: 2 },
  { code: '40_5_RENT', label: 'ค่าเช่าอสังหาริมทรัพย์ / ยานพาหนะ', defaultRate: 5 },
  { code: '40_1_SALARY', label: 'เงินเดือน / ค่าจ้าง / โบนัส (40(1))', defaultRate: 3 },
  { code: '40_8_REWARD', label: 'รางวัล / ส่วนลด / ประโยชน์ใดๆ จากการส่งเสริมการขาย', defaultRate: 3 },
  // ประเภทเงินได้ตามแบบหนังสือรับรอง 50 ทวิ (ข้อ 1-6); "(กรุณาระบุ)" = ให้ผู้ใช้พิมพ์รายละเอียดเอง
  { code: '50T_1', label: '1. เงินเดือน ค่าจ้าง เบี้ยเลี้ยง โบนัส ฯลฯ ตามมาตรา 40 (1)' },
  { code: '50T_2', label: '2. ค่าธรรมเนียม ค่านายหน้า ฯลฯ ตามมาตรา 40 (2)' },
  { code: '50T_3', label: '3. ค่าแห่งลิขสิทธิ์ ฯลฯ ตามมาตรา 40 (3)' },
  { code: '50T_4A', label: '4. (ก) ดอกเบี้ย ฯลฯ ตามมาตรา 40 (4) (ก)' },
  { code: '50T_4B11', label: '4. (ข)(1.1) กิจการที่ต้องเสียภาษีเงินได้นิติบุคคลในอัตราร้อยละ 30 ของกำไรสุทธิ' },
  { code: '50T_4B12', label: '4. (ข)(1.2) กิจการที่ต้องเสียภาษีเงินได้นิติบุคคลในอัตราร้อยละ 25 ของกำไรสุทธิ' },
  { code: '50T_4B13', label: '4. (ข)(1.3) กิจการที่ต้องเสียภาษีเงินได้นิติบุคคลในอัตราอื่น ของกำไรสุทธิ (กรุณาระบุ)' },
  { code: '50T_4B21', label: '4. (ข)(2.1) กำไรสุทธิของกิจการที่ได้รับยกเว้นภาษีเงินได้นิติบุคคล' },
  { code: '50T_4B22', label: '4. (ข)(2.2) เงินปันผลหรือเงินส่วนแบ่งของกำไรที่ได้รับยกเว้น' },
  { code: '50T_4B23', label: '4. (ข)(2.3) กำไรสุทธิส่วนที่ได้หักผลขาดทุนสุทธิยกมาไม่เกิน 5 ปี' },
  { code: '50T_4B24', label: '4. (ข)(2.4) กำไรที่รับรู้ทางบัญชีโดยวิธีส่วนได้เสีย (equity method)' },
  { code: '50T_4B25', label: '4. (ข)(2.5) อื่นๆ (กรุณาระบุ)' },
  { code: '50T_5', label: '5. การจ่ายเงินได้ที่ต้องหักภาษี ณ ที่จ่าย ตามคำสั่งกรมสรรพากรที่ออกตามมาตรา 3 เตรส' },
  { code: '50T_6', label: '6. อื่นๆ (กรุณาระบุ)' },
]

const SPEC_MARK = '(กรุณาระบุ)'

/** ประเภทเงินได้ที่ต้องให้ผู้ใช้ระบุรายละเอียดเอง */
export function needsIncomeSpec(label = '') {
  return String(label).includes(SPEC_MARK)
}

/** แทน "(กรุณาระบุ)" ด้วยข้อความที่ผู้ใช้พิมพ์ เช่น "6. อื่นๆ (ค่าซ่อมเครื่อง)"; ยังไม่พิมพ์ = คงป้ายเดิม */
export function applyIncomeSpec(label = '', spec = '') {
  const text = String(spec || '').trim()
  return text && needsIncomeSpec(label) ? String(label).replace(SPEC_MARK, `(${text})`) : label
}

export const WHT_VAT_TYPE_OPTIONS = [
  { value: 'exclude', label: 'ไม่รวมภาษีมูลค่าเพิ่ม' },
  { value: 'include', label: 'รวมภาษีมูลค่าเพิ่ม' },
  { value: 'none', label: 'ไม่มีภาษีมูลค่าเพิ่ม' },
]

/**
 * Resolve tax_type ('WHT_3' | 'WHT_53') from vendor name or explicit entity type.
 */
export function resolveWhtTaxType(vendorName = '', entityType = '') {
  const form = detectWhtFormType(vendorName, entityType)
  return form === 'ภ.ง.ด.3' ? 'WHT_3' : 'WHT_53'
}

/**
 * Compute WHT amount from pre-VAT base and rate (%).
 */
export function computeWhtAmount(baseAmount, whtRate) {
  const base = Math.max(0, Number(baseAmount) || 0)
  const rate = Math.max(0, Number(whtRate) || 0)
  return round2(base * (rate / 100))
}

/**
 * Calculate a single WHT income line item according to VAT mode.
 */
export function computeWhtLineItem({ amount = 0, whtRate = 0, vatType = 'exclude' } = {}) {
  const raw = Math.max(0, Number(amount) || 0)
  const rate = Math.max(0, Number(whtRate) || 0)

  let exemptAmount = 0
  let taxableAmount = 0
  let vatAmount = 0
  let baseAmount = 0

  if (vatType === 'include') {
    baseAmount = round2(raw / 1.07)
    taxableAmount = baseAmount
    vatAmount = round2(raw - baseAmount)
  } else if (vatType === 'none') {
    exemptAmount = round2(raw)
    baseAmount = exemptAmount
    vatAmount = 0
  } else {
    // 'exclude'
    baseAmount = round2(raw)
    taxableAmount = baseAmount
    vatAmount = round2(baseAmount * 0.07)
  }

  const whtLineAmount = round2(baseAmount * (rate / 100))
  return {
    amount: round2(raw),
    exemptAmount,
    taxableAmount,
    baseAmount,
    vatAmount,
    whtLineAmount,
  }
}

/**
 * Calculate 6-line document summary across all WHT line items.
 */
export function computeWhtDocumentSummary(items = []) {
  let exemptTotal = 0
  let taxableTotal = 0
  let vatTotal = 0
  let whtTotal = 0

  const lineResults = items.map((it) => {
    let calc = computeWhtLineItem({
      amount: it?.amount,
      whtRate: it?.whtRate ?? it?.wht_rate,
      vatType: it?.vatType ?? it?.vat_type ?? 'exclude',
    })
    // a line loaded for editing keeps its stored money until its amount, rate or VAT mode changes
    const s = it?.stored
    if (s && String(it.amount) === String(s.amount) && Number(it.wht_rate) === Number(s.wht_rate) && it.vat_type === s.vat_type) {
      calc = { ...calc, baseAmount: s.base, vatAmount: s.vat, whtLineAmount: s.wht, taxableAmount: s.vat_type === 'none' ? 0 : s.base, exemptAmount: s.vat_type === 'none' ? s.base : 0 }
    }
    exemptTotal += calc.exemptAmount
    taxableTotal += calc.taxableAmount
    vatTotal += calc.vatAmount
    whtTotal += calc.whtLineAmount
    return calc
  })

  exemptTotal = round2(exemptTotal)
  taxableTotal = round2(taxableTotal)
  vatTotal = round2(vatTotal)
  whtTotal = round2(whtTotal)

  const preVatTotal = round2(exemptTotal + taxableTotal)
  const grandTotal = round2(preVatTotal + vatTotal)
  const netPayable = round2(Math.max(0, grandTotal - whtTotal))

  return {
    lineResults,
    exemptTotal,
    taxableTotal,
    preVatTotal,
    vatTotal,
    grandTotal,
    whtTotal,
    netPayable,
  }
}

/** One tax_records row per income line with an amount; `header` holds the columns shared by the document. */
export function buildWhtTaxRows(header, items = [], lineResults = []) {
  return items.flatMap((item, i) => {
    const calc = lineResults[i]
    if (!calc || calc.amount <= 0) return []
    return [{
      ...header,
      ...(item.sourceId && { id: item.sourceId }),
      income_type: item.income_type,
      wht_rate: Number(item.wht_rate) || 0,
      base_amount: calc.baseAmount,
      vat_amount: calc.vatAmount,
      wht_amount: calc.whtLineAmount,
    }]
  })
}

export const WHT_FILED = 'ยื่นภาษีแล้ว'

/** ยื่นแล้ว = ล็อก (DB trigger 102 บังคับซ้ำ): แก้/ยกเลิก/ลบไม่ได้จนกว่าจะรีเซ็ตเป็น "รอยื่นภาษี" */
export function isWhtFiled(row) {
  return row?.status === WHT_FILED
}

/**
 * ตัวกรองสถานะการยื่น: 'ALL' | 'PENDING' (ยังไม่ยื่น ไม่นับยกเลิก) | 'FILED'
 * filedFrom/filedTo (YYYY-MM-DD) กรองตามวันที่ยื่น ใช้เมื่อมีค่าเท่านั้น
 */
export function matchesWhtFilingFilter(row, filter = 'ALL', { filedFrom = '', filedTo = '' } = {}) {
  if (filter === 'PENDING' && (isWhtFiled(row) || row?.status === 'ยกเลิก')) return false
  if (filter === 'FILED' && !isWhtFiled(row)) return false
  if (filedFrom || filedTo) {
    if (!row?.filed_at) return false
    // filed_at is UTC; the range is picked in Thai calendar days
    const d = new Date(row.filed_at).toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' })
    if (filedFrom && d < filedFrom) return false
    if (filedTo && d > filedTo) return false
  }
  return true
}

/** Tax period from ?year=&month=; a missing or unselectable period falls back to the current month. */
export function whtPeriodFromParams(params, now = new Date()) {
  const year = Number(params.get('year'))
  const month = Number(params.get('month'))
  const thisYear = now.getFullYear()
  const valid = Number.isInteger(year) && year >= thisYear - 2 && year <= thisYear + 1
    && Number.isInteger(month) && month >= 1 && month <= 12
  return valid ? { year, month } : { year: thisYear, month: now.getMonth() + 1 }
}

/** Form filter from ?form=; anything but a WHT_FORMS id shows every form. */
export function whtFormFromParams(params) {
  const form = params.get('form')
  return WHT_FORMS.some((f) => f.id === form) ? form : 'ALL'
}

/** Document numbers inside typed or stored reference texts; a word without a digit is not a number. */
export function whtRefTokens(refs = []) {
  return refs.flatMap((r) => String(r || '').toUpperCase().split(/[\s(),]+/)).filter((t) => /\d/.test(t))
}

/**
 * Documents that may cover the same payment as `head`: same payee in the same tax month, or a shared document
 * number in any month. `head` holds tax_records columns plus `refs` (texts with document numbers).
 * Only rows with a journal come from a payment in the system; `origin` 'manual' leaves those out.
 * Lines of one document are added up; the document itself (same document_no) is skipped.
 */
export function findWhtDuplicates(rows = [], head = {}, origin = 'all') {
  const taxId = normalizeTaxId(head.recipient_tax_id)
  const name = normalizeName(head.recipient_name)
  const refs = new Set(whtRefTokens(head.refs))
  const samePayee = (r) => {
    if (r.contact_id && r.contact_id === head.contact_id) return true
    const rowTaxId = normalizeTaxId(r.recipient_tax_id)
    if (rowTaxId && taxId) return rowTaxId === taxId
    const rowName = normalizeName(r.recipient_name || r.party_name)
    return Boolean(rowName) && rowName === name
  }
  const docs = new Map()
  for (const r of rows) {
    const manual = !r.journal_entry_id
    if (r.status === 'ยกเลิก' || (origin === 'manual' && !manual)) continue
    if (head.document_no && r.document_no === head.document_no) continue
    const sameMonth = Number(r.tax_month) === Number(head.tax_month) && Number(r.tax_year) === Number(head.tax_year)
    const sameRef = whtRefTokens([r.source_doc_no, r.vendor_tax_invoice_no]).some((t) => refs.has(t))
    if (!sameRef && !(sameMonth && samePayee(r))) continue
    const doc = docs.get(r.document_no) || {
      document_no: r.document_no, source_doc_no: r.source_doc_no, ref: r.vendor_tax_invoice_no, manual, document_date: r.document_date, base: 0, wht: 0,
    }
    doc.base = round2(doc.base + Number(r.base_amount || 0))
    doc.wht = round2(doc.wht + Number(r.wht_amount || 0))
    docs.set(r.document_no, doc)
  }
  return [...docs.values()]
}
