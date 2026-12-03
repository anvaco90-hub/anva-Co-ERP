import { detectWhtFormType } from './expenseFormUtils.js'

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100

export const WHT_INCOME_TYPES = [
  { code: '40_2_SERVICE', label: 'ค่าบริการ / ค่าจ้างทำของ', defaultRate: 3 },
  { code: '40_8_TRANSPORT', label: 'ค่าขนส่ง / ค่าเบี้ยประกันวินาศภัย', defaultRate: 1 },
  { code: '40_8_AD', label: 'ค่าโฆษณา', defaultRate: 2 },
  { code: '40_5_RENT', label: 'ค่าเช่าอสังหาริมทรัพย์ / ยานพาหนะ', defaultRate: 5 },
  { code: '40_1_SALARY', label: 'เงินเดือน / ค่าจ้าง / โบนัส (40(1))', defaultRate: 3 },
  { code: '40_8_REWARD', label: 'รางวัล / ส่วนลด / ประโยชน์ใดๆ จากการส่งเสริมการขาย', defaultRate: 3 },
]

export const WHT_VAT_TYPE_OPTIONS = [
  { value: 'exclude', label: 'ไม่รวมภาษีมูลค่าเพิ่ม' },
  { value: 'include', label: 'รวมภาษีมูลค่าเพิ่ม' },
  { value: 'none', label: 'ไม่มีภาษีมูลค่าเพิ่ม' },
]

/**
 * Generate default WT running number in format WTYYYYMMXXXX.
 */
export function generateWtDocNo(dateStr = new Date().toISOString().slice(0, 10)) {
  const ym = String(dateStr || '').replace(/-/g, '').slice(0, 6) || new Date().toISOString().slice(0, 7).replace('-', '')
  const rand = Math.floor(1000 + Math.random() * 9000)
  return `WT${ym}${rand}`
}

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
    const calc = computeWhtLineItem({
      amount: it?.amount,
      whtRate: it?.whtRate ?? it?.wht_rate,
      vatType: it?.vatType ?? it?.vat_type ?? 'exclude',
    })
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
