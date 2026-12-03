const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100

export const EXPENSE_STATUS_OPTIONS = [
  { value: 'รอดำเนินการ', label: 'รอดำเนินการ' },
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
export function detectWhtFormType(vendorName = '', entityType = '') {
  const et = String(entityType || '').toLowerCase()
  if (et === 'juristic' || et === 'นิติบุคคล' || et === 'company') return 'ภ.ง.ด.53'
  if (et === 'individual' || et === 'natural' || et === 'บุคคลธรรมดา') return 'ภ.ง.ด.3'
  const isJuristic = /บริษัท|บจก|หจก|ห้างหุ้นส่วน|จำกัด|มหาชน|corp|co\.,?\s*ltd|inc\.?/i.test(String(vendorName || ''))
  return isJuristic ? 'ภ.ง.ด.53' : 'ภ.ง.ด.3'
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
  let subtotal = rawSum
  let vatAmount = 0

  if (priceType === 'no_vat' || !vatEnabled || rate === 0) {
    subtotal = rawSum
    vatAmount = 0
  } else if (priceType === 'include_vat') {
    subtotal = round2(rawSum / (1 + rate / 100))
    vatAmount = vatOverride !== null && vatOverride !== '' && !Number.isNaN(Number(vatOverride))
      ? round2(Math.max(0, Number(vatOverride)))
      : round2(rawSum - subtotal)
  } else {
    subtotal = rawSum
    vatAmount = vatOverride !== null && vatOverride !== '' && !Number.isNaN(Number(vatOverride))
      ? round2(Math.max(0, Number(vatOverride)))
      : round2(subtotal * (rate / 100))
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
