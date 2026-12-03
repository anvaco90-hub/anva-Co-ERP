import { detectWhtFormType } from './expenseFormUtils.js'

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100

export const WHT_INCOME_TYPES = [
  { label: 'ค่าจ้างทำของ / ค่าบริการ / ผู้รับเหมา', defaultRate: 3 },
  { label: 'ค่าขนส่ง / ค่าเบี้ยประกันวินาศภัย', defaultRate: 1 },
  { label: 'ค่าโฆษณา', defaultRate: 2 },
  { label: 'ค่าเช่าทรัพย์สิน / ยานพาหนะ / เครื่องจักร', defaultRate: 5 },
  { label: 'เงินเดือน / ค่าจ้าง / โบนัส (40(1))', defaultRate: 3 },
  { label: 'อื่นๆ (ระบุเอง)', defaultRate: 3 },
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
 * Resolve tax_type ('WHT_3' | 'WHT_53') from vendor name or explicit form selection.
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
