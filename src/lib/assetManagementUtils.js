import { round2 } from './tax.js'
import { localToday } from './dates.js'

/** company_assets.status: label and StatusBadge tone, shared by the accounting and HR pages. */
export const ASSET_STATUS = {
  in_use: { value: 'in_use', label: 'ใช้งานอยู่', tone: 'success' },
  disposed: { value: 'disposed', label: 'จำหน่ายแล้ว', tone: 'warning' },
  inactive: { value: 'inactive', label: 'ชำรุด/ตัดจำหน่าย', tone: 'danger' },
}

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

const DAY = 86400000

/** Straight-line amount from `from` to `to` (UTC ms, both days included). Every calendar year adds days / days in that year, so a full year is exactly `annual`. */
function straightLine(annual, from, to) {
  let total = 0
  for (let start = from; start <= to; ) {
    const year = new Date(start).getUTCFullYear()
    const end = Math.min(to, Date.UTC(year, 11, 31))
    total += annual * (((end - start) / DAY + 1) / (isLeapYear(year) ? 366 : 365))
    start = end + DAY
  }
  return total
}

/**
 * Compute Pro-rata Daily Straight-Line depreciation (supporting 365/366 leap year & salvage cap).
 * `broughtForward` = depreciation up to the day before periodStart: the opening amount typed at registration plus every
 * earlier period, worked out from the dates (postings keep only a total for all assets). Counting starts the day after
 * brought_forward_date when there is an opening amount, else on the start-use date.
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
  const bfDate = broughtForward > 0 && asset?.brought_forward_date ? new Date(`${String(asset.brought_forward_date).slice(0, 10)}T00:00:00Z`) : null
  let aStart = new Date(`${startIso}T00:00:00Z`)
  if (bfDate && !Number.isNaN(bfDate.getTime()) && !(aStart > bfDate)) aStart = new Date(bfDate.getTime() + DAY)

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
      netBookValue: asset?.status === 'disposed' ? 0 : round2(Math.max(0, cost - broughtForward)),
    }
  }

  const depreciableBase = Math.max(0, cost - salvage)
  const annualDepr = depreciableBase / years
  const remainingDepreciable = Math.max(0, round2(depreciableBase - broughtForward))
  // the period is the difference of two capped running totals, so periods always add up and stop at the salvage value
  const runningTotal = (until) => Math.min(remainingDepreciable, round2(straightLine(annualDepr, aStart.getTime(), until)))
  const beforePeriod = activeDays > 0 ? runningTotal(pStart.getTime() - DAY) : 0
  const periodDepreciation = activeDays > 0 ? round2(runningTotal(pEnd.getTime()) - beforePeriod) : 0
  const openingAccumulated = round2(broughtForward + beforePeriod)
  const totalAccumulated = round2(openingAccumulated + periodDepreciation)
  const openingNbv = round2(Math.max(salvage, cost - openingAccumulated))
  const netBookValue = round2(Math.max(salvage, cost - totalAccumulated))

  return {
    activeDays,
    cost: round2(cost),
    salvage: round2(salvage),
    broughtForward: openingAccumulated,
    openingNbv,
    periodDepreciation,
    totalAccumulated,
    netBookValue,
  }
}

/** Active postings this asset was part of: made since it was registered, for a period it was in use. Migration 207 locks its figures by the same rule. */
export function assetPostings(asset, postings = []) {
  const start = asset.start_use_date || asset.purchase_date
  return postings.filter((p) =>
    p.status !== 'cancelled' &&
    (!asset.created_at || !p.created_at || new Date(p.created_at) >= new Date(asset.created_at)) &&
    (!start || String(p.period_end) >= String(start)))
}

/** Figures of one asset for a period report. A disposed asset counts up to its disposal date, then leaves the books. */
export function computeReportFigures(asset, periodStart, periodEnd) {
  const out = asset.status === 'disposed' && asset.disposal_date
  if (!out) return computePeriodDepreciation(asset, periodStart, periodEnd)
  const live = { ...asset, status: 'in_use' }
  if (asset.disposal_date > periodEnd) return computePeriodDepreciation(live, periodStart, periodEnd)
  if (asset.disposal_date >= periodStart) return { ...computePeriodDepreciation(live, periodStart, asset.disposal_date), netBookValue: 0 }
  return { ...computePeriodDepreciation(asset, periodStart, periodEnd), activeDays: 0, broughtForward: 0, openingNbv: 0, totalAccumulated: 0 }
}

/**
 * Amounts of a disposal on `date`. Posted depreciation = the opening amount plus this asset's share of every active posting
 * made since it was registered; the catch-up is what is still missing up to the disposal date. result > 0 is a gain.
 */
export function computeAssetDisposal(asset, postings = [], date, proceeds = 0) {
  const live = { ...asset, status: 'in_use' }
  const posted = assetPostings(asset, postings)
    .reduce((sum, p) => sum + computePeriodDepreciation(live, p.period_start, p.period_end).periodDepreciation, 0)
  const postedAccumulated = round2(Math.max(0, Number(asset.brought_forward_depreciation) || 0) + posted)
  const { cost, totalAccumulated } = computePeriodDepreciation(live, asset.start_use_date || asset.purchase_date || date, date)
  const catchUp = Math.max(0, round2(totalAccumulated - postedAccumulated))
  const netBookValue = round2(cost - postedAccumulated - catchUp)
  return { cost, postedAccumulated, catchUp, netBookValue, result: round2(proceeds - netBookValue), postingCount: postings.filter((p) => p.status !== 'cancelled').length }
}

/** Journal lines of one posting: one debit per depreciation account, one credit per accumulated account. */
export function buildDepreciationJournalLines(rows = []) {
  const debits = {}
  const credits = {}
  for (const { asset, calc } of rows) {
    if (!(calc.periodDepreciation > 0)) continue
    const dr = asset.depreciation_account_code || '5240-01'
    const cr = asset.accum_depr_account_code || '1590-01'
    debits[dr] = round2((debits[dr] || 0) + calc.periodDepreciation)
    credits[cr] = round2((credits[cr] || 0) + calc.periodDepreciation)
  }
  return [
    ...Object.entries(debits).map(([code, debit]) => ({ code, debit, credit: 0 })),
    ...Object.entries(credits).map(([code, credit]) => ({ code, debit: 0, credit })),
  ]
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

/** Posts one depreciation period in one transaction (RPC, 214 and 217), to the accounts of each asset. Returns the journal number. */
export async function postDepreciation(client, { start, end, rows }) {
  const { data, error } = await client.rpc('post_asset_depreciation', {
    p_start: start,
    p_end: end,
    p_lines: buildDepreciationJournalLines(rows),
    p_asset_ids: rows.map((r) => r.asset.id),
  })
  if (error) throw new Error(error.message)
  return data
}
