const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100

export const DEFAULT_ASSET_CATEGORIES = [
  {
    id: 'cat-vehicle',
    name: 'ยานพาหนะและเครื่องจักรกลหนัก',
    useful_life_years: 5,
    depreciation_rate: 20,
    asset_account_code: '1520-01',
    depreciation_account_code: '5240-01',
    accum_depr_account_code: '1590-01',
  },
  {
    id: 'cat-building',
    name: 'อาคารสำนักงานและสโตร์',
    useful_life_years: 20,
    depreciation_rate: 5,
    asset_account_code: '1510-01',
    depreciation_account_code: '5240-01',
    accum_depr_account_code: '1590-01',
  },
  {
    id: 'cat-equipment',
    name: 'เครื่องมือช่างและอุปกรณ์สำนักงาน',
    useful_life_years: 5,
    depreciation_rate: 20,
    asset_account_code: '1520-01',
    depreciation_account_code: '5240-01',
    accum_depr_account_code: '1590-01',
  },
  {
    id: 'cat-it',
    name: 'คอมพิวเตอร์และซอฟต์แวร์',
    useful_life_years: 3,
    depreciation_rate: 33.33,
    asset_account_code: '1520-01',
    depreciation_account_code: '5240-01',
    accum_depr_account_code: '1590-01',
  },
]

export function generateAssetCode(dateStr = new Date().toISOString().slice(0, 10)) {
  const ym = String(dateStr || '').replace(/-/g, '').slice(0, 6) || new Date().toISOString().slice(0, 7).replace('-', '')
  const rand = Math.floor(100 + Math.random() * 900)
  return `AST-${ym}-${rand}`
}

/**
 * Compute straight-line depreciation for a date range based on actual active days.
 */
export function computePeriodDepreciation(asset, periodStart, periodEnd) {
  const cost = Math.max(0, Number(asset?.purchase_cost) || 0)
  const salvage = Math.max(0, Number(asset?.salvage_value ?? 1) || 0)
  const broughtForward = Math.max(0, Number(asset?.brought_forward_depreciation) || 0)
  const years = Math.max(0.1, Number(asset?.useful_life_years) || 5)
  const depreciableBase = Math.max(0, cost - salvage)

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

  const annualDepr = depreciableBase / years
  const rawPeriodDepr = round2(annualDepr * (activeDays / 365))
  const remainingDepreciable = Math.max(0, round2(depreciableBase - broughtForward))
  const periodDepreciation = Math.min(remainingDepreciable, rawPeriodDepr)
  const totalAccumulated = round2(broughtForward + periodDepreciation)
  const netBookValue = round2(Math.max(salvage, cost - totalAccumulated))

  return {
    activeDays,
    cost: round2(cost),
    salvage: round2(salvage),
    broughtForward: round2(broughtForward),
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
    ค่าเสื่อมราคาประจำงวด: row.calc.periodDepreciation,
    ค่าเสื่อมสะสมรวม: row.calc.totalAccumulated,
    มูลค่าคงเหลือตามบัญชี_NBV: row.calc.netBookValue,
  }))
}
