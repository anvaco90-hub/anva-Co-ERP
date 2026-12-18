import { round2 } from './tax.js'
import { categoryName } from './boqPresets.js'
/**
 * BOQ Labor Calculation Helpers
 * สูตรมาตรฐาน: ค่าแรง (บาท) = (kWp * 1000) * 3 (ปัดเศษทศนิยม 2 ตำแหน่ง)
 */

export const LABOR_RATE_PER_WATT = 3

/**
 * คำนวณค่าแรงจากขนาดระบบ (kWp) ด้วยสูตร (kw * 1000) * ratePerWatt
 * @param {number|string} kwp
 * @param {number} ratePerWatt
 * @returns {number}
 */
export function calculateKwLaborCost(kwp, ratePerWatt = LABOR_RATE_PER_WATT) {
  const kw = Number(kwp)
  if (!Number.isFinite(kw) || kw <= 0) return 0
  return round2(kw * 1000 * ratePerWatt)
}

/**
 * คำนวณยอดรวมค่าแรงรายบรรทัด (รองรับจำนวนทศนิยมและปัดเศษ 2 ตำแหน่ง)
 * @param {number|string} quantity
 * @param {number|string} unitCost
 * @returns {number}
 */
export function calculateLaborLineTotal(quantity, unitCost) {
  const qty = Number(quantity)
  const cost = Number(unitCost)
  if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(cost) || cost <= 0) return 0
  return round2(qty * cost)
}

/**
 * ซิงค์ค่าแรงรายการหลักตามค่า kWp (เว้นแต่ผู้ใช้แก้ไขตัวเลขด้วยตัวเองแล้ว)
 * @param {Array} laborItems
 * @param {number|string} kwp
 * @param {boolean} isManualOverride
 * @returns {Array}
 */
export function syncLaborItemsWithKwp(laborItems = [], kwp, isManualOverride = false) {
  if (isManualOverride || !Array.isArray(laborItems) || laborItems.length === 0) {
    return laborItems
  }
  const kw = Number(kwp)
  const watts = Number.isFinite(kw) && kw > 0 ? round2(kw * 1000) : 0
  return laborItems.map((item, idx) => {
    if (idx !== 0) return item
    const existingRate = Number(item.labor_unit_cost)
    const rate =
      item.labor_unit_cost !== '' &&
        item.labor_unit_cost != null &&
        Number.isFinite(existingRate) &&
        existingRate > 0
        ? String(item.labor_unit_cost)
        : String(LABOR_RATE_PER_WATT)
    return {
      ...item,
      quantity: watts > 0 ? String(watts) : '',
      unit: 'Watt',
      labor_unit_cost: rate,
    }
  })
}

/** แถวที่เป็นค่าแรงล้วน (ไม่ใช่พัสดุ) */
export function isLaborOnlyItem(it) {
  const category = String(it.category || '').toLowerCase()
  return (Number(it.labor_unit_cost || 0) > 0 && Number(it.material_unit_cost || 0) === 0) ||
    category.includes('ค่าแรง') ||
    category.includes('labor')
}

export const PRINT_ITEMS_PER_CATEGORY = 2

/**
 * จัดกลุ่มรายการสำหรับใบพิมพ์ BOQ: ปกติตัดแถวค่าแรงออก และแสดงไม่เกิน 2 รายการต่อหมวด (เปิดได้ด้วย withLabor / allItems)
 * รายการที่เกินไม่แสดงในใบ ยอดสรุปท้ายใบยังเป็นยอดเต็มของ BOQ
 */
export function buildBoqPrintGroups(items = [], { withLabor = false, allItems = false } = {}) {
  const groups = new Map()
  items.filter((it) => withLabor || !isLaborOnlyItem(it)).forEach((it) => {
    const category = categoryName(it.category) || 'งานทั่วไป'
    if (!groups.has(category)) groups.set(category, [])
    const unitPrice = Number((isLaborOnlyItem(it) && Number(it.labor_unit_cost)) || it.material_unit_cost || 0)
    groups.get(category).push({ ...it, print_unit: unitPrice, print_total: Number(it.quantity || 0) * unitPrice })
  })
  const limit = allItems ? Infinity : PRINT_ITEMS_PER_CATEGORY
  return [...groups].map(([category, rows]) => ({ category, shown: rows.slice(0, limit) }))
}

/** ยอดรวมแถวค่าแรงล้วน ใช้แสดงเป็นบรรทัดเดียวในใบส่งลูกค้าที่ซ่อนรายละเอียดค่าแรง */
export function boqLaborSummary(items = []) {
  const rows = items.filter(isLaborOnlyItem)
  const total = rows.reduce(
    (sum, it) => sum + Number(it.quantity || 0) * Number((Number(it.labor_unit_cost) || it.material_unit_cost) || 0),
    0
  )
  return { count: rows.length, total }
}
