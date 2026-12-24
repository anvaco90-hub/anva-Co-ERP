import { round2 } from './tax.js'
import { localToday } from './dates.js'
export const DEFAULT_ASSET_CATEGORIES = [
  {
    id: 'cat-vehicle',
    name: 'ยานพาหนะและเครื่องจักรกลหนัก',
    name_en: 'Vehicles & Heavy Machinery',
    depreciate_enabled: true,
    useful_life_years: 5,
    depreciation_rate: 20,
    asset_account_code: '1520-01',
    depreciation_account_code: '5240-01',
    accum_depr_account_code: '1590-01',
  },
  {
    id: 'cat-building',
    name: 'อาคารสำนักงานและสโตร์',
    name_en: 'Buildings & Warehouse',
    depreciate_enabled: true,
    useful_life_years: 20,
    depreciation_rate: 5,
    asset_account_code: '1510-01',
    depreciation_account_code: '5240-01',
    accum_depr_account_code: '1590-01',
  },
  {
    id: 'cat-equipment',
    name: 'เครื่องมือช่างและอุปกรณ์สำนักงาน',
    name_en: 'Tools & Office Equipment',
    depreciate_enabled: true,
    useful_life_years: 5,
    depreciation_rate: 20,
    asset_account_code: '1520-01',
    depreciation_account_code: '5240-01',
    accum_depr_account_code: '1590-01',
  },
  {
    id: 'cat-it',
    name: 'คอมพิวเตอร์และซอฟต์แวร์',
    name_en: 'Computers & Software',
    depreciate_enabled: true,
    useful_life_years: 3,
    depreciation_rate: 33.33,
    asset_account_code: '1520-01',
    depreciation_account_code: '5240-01',
    accum_depr_account_code: '1590-01',
  },
]

export function generateAssetCode(dateStr = localToday()) {
  const ym = String(dateStr || '').replace(/-/g, '').slice(0, 6) || localToday().slice(0, 7).replace('-', '')
  const rand = Math.floor(100 + Math.random() * 900)
  return `AST-${ym}-${rand}`
}

export function isLeapYear(year) {
  const y = Number(year)
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0
}

export function calcMonthsUsed(startDate, refDate = localToday()) {
  if (!startDate) return 0
  const s = new Date(`${String(startDate).slice(0, 10)}T00:00:00Z`)
  const r = new Date(`${String(refDate).slice(0, 10)}T00:00:00Z`)
  if (Number.isNaN(s.getTime()) || Number.isNaN(r.getTime()) || r < s) return 0
  const months = (r.getUTCFullYear() - s.getUTCFullYear()) * 12 + (r.getUTCMonth() - s.getUTCMonth())
  return Math.max(0, months)
}

/**
 * Check if a date range [periodStart, periodEnd] overlaps any active (non-cancelled) posted period.
 */
export function hasOverlappingDepreciationPeriod(postings = [], periodStart, periodEnd) {
  if (!periodStart || !periodEnd) return false
  const s = String(periodStart).slice(0, 10)
  const e = String(periodEnd).slice(0, 10)
  return postings.some((p) => {
    if (!p || p.status === 'cancelled') return false
    const ps = String(p.period_start || '').slice(0, 10)
    const pe = String(p.period_end || '').slice(0, 10)
    if (!ps || !pe) return false
    return s <= pe && e >= ps
  })
}

/** True when `period` ({ start, end }) can be posted: no non-cancelled posting overlaps it (overlaps would double-depreciate too). */
export function canRepostPeriod(postings = [], period = {}) {
  return !hasOverlappingDepreciationPeriod(postings, period.start, period.end)
}

/**
 * Compute Pro-rata Daily Straight-Line depreciation (supporting 365/366 leap year & salvage cap).
 */
export function computePeriodDepreciation(asset, periodStart, periodEnd) {
  const cost = Math.max(0, Number(asset?.purchase_cost) || 0)
  const salvage = Math.max(0, Number(asset?.salvage_value ?? 1) || 0)
  const broughtForward = Math.max(0, Number(asset?.brought_forward_depreciation) || 0)
  const years = Math.max(0.1, Number(asset?.useful_life_years) || 5)
  const deprEnabled = asset?.depreciate_enabled !== false && asset?.status !== 'disposed'

  const startIso = String(asset?.start_use_date || asset?.purchase_date || periodStart || '').slice(0, 10)
  const pStart = new Date(`${String(periodStart).slice(0, 10)}T00:00:00Z`)
  const pEnd = new Date(`${String(periodEnd).slice(0, 10)}T00:00:00Z`)
  const aStart = new Date(`${startIso}T00:00:00Z`)

  let activeDays = 0
  if (!Number.isNaN(pStart.getTime()) && !Number.isNaN(pEnd.getTime()) && pEnd >= pStart) {
    const effStart = !Number.isNaN(aStart.getTime()) && aStart > pStart ? aStart : pStart
    if (pEnd >= effStart) {
      activeDays = Math.floor((pEnd.getTime() - effStart.getTime()) / 86400000) + 1
    }
  }

  if (!deprEnabled) {
    return {
      activeDays,
      cost: round2(cost),
      salvage: round2(salvage),
      broughtForward: round2(broughtForward),
      openingNbv: round2(Math.max(0, cost - broughtForward)),
      periodDepreciation: 0,
      totalAccumulated: round2(broughtForward),
      netBookValue: round2(Math.max(0, cost - broughtForward)),
    }
  }

  const depreciableBase = Math.max(0, cost - salvage)
  const daysInYear = !Number.isNaN(pEnd.getTime()) && isLeapYear(pEnd.getUTCFullYear()) ? 366 : 365
  const annualDepr = depreciableBase / years
  const rawPeriodDepr = round2(annualDepr * (activeDays / daysInYear))
  const remainingDepreciable = Math.max(0, round2(depreciableBase - broughtForward))
  const periodDepreciation = Math.min(remainingDepreciable, rawPeriodDepr)
  const totalAccumulated = round2(broughtForward + periodDepreciation)
  const openingNbv = round2(Math.max(salvage, cost - broughtForward))
  const netBookValue = round2(Math.max(salvage, cost - totalAccumulated))

  return {
    activeDays,
    cost: round2(cost),
    salvage: round2(salvage),
    broughtForward: round2(broughtForward),
    openingNbv,
    periodDepreciation,
    totalAccumulated,
    netBookValue,
  }
}

export function buildDepreciationCsvRows(calcList = [], periodStart = '', periodEnd = '') {
  return calcList.map((row, idx) => ({
    ลำดับ: idx + 1,
    รหัสสินทรัพย์: row.asset.asset_code,
    ชื่อสินทรัพย์: row.asset.asset_name,
    หมวดหมู่: row.asset.category,
    ช่วงเวลาเริ่มต้น: periodStart,
    ช่วงเวลาสิ้นสุด: periodEnd,
    จำนวนวันใช้งาน: row.calc.activeDays,
    ราคาทุน: row.calc.cost,
    ค่าเสื่อมยกมา: row.calc.broughtForward,
    ราคาตามบัญชียกมา: row.calc.openingNbv,
    ค่าเสื่อมราคาประจำงวด: row.calc.periodDepreciation,
    ค่าเสื่อมสะสมรวม: row.calc.totalAccumulated,
    มูลค่าคงเหลือตามบัญชี_NBV: row.calc.netBookValue,
  }))
}

/** Posts one depreciation period in one transaction (RPC, 205). Returns the journal number. */
export async function postDepreciation(client, { start, end, total, assetCount }) {
  const amount = Math.round((Number(total) + Number.EPSILON) * 100) / 100
  const { data, error } = await client.rpc('post_asset_depreciation', { p_start: start, p_end: end, p_total: amount, p_asset_count: assetCount })
  if (error) throw new Error(error.message)
  return data
}
