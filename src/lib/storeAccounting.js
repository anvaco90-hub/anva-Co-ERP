import { round2 } from './tax.js'

/**
 * Compute weighted average unit cost after returning items back to Main Store.
 */
export function computeReturnWeightedAvgCost({
  curQty = 0,
  curAvgCost = 0,
  returnQty = 0,
  returnUnitCost = 0,
}) {
  const q0 = Math.max(0, Number(curQty) || 0)
  const c0 = Math.max(0, Number(curAvgCost) || 0)
  const q1 = Math.max(0, Number(returnQty) || 0)
  const c1 = Math.max(0, Number(returnUnitCost) || 0)

  const nextQty = q0 + q1
  if (nextQty <= 0) return round2(c0 || c1)
  if (q1 <= 0) return round2(c0)
  if (c1 <= 0 && c0 > 0) return round2(c0)
  return round2(((q0 * c0) + (q1 * c1)) / nextQty)
}

/**
 * Compute total pre-VAT inventory valuation for a Stock Issue batch.
 */
export function computeIssueTotalCost(lines = [], itemsMap = {}) {
  return round2(
    (lines || []).reduce((sum, l) => {
      const qty = Math.max(0, Number(l?.quantity) || 0)
      const inv = itemsMap?.[l?.item_id] || l?.inventory_items || null
      const unitCost =
        Number(l?.unit_cost) > 0
          ? Number(l.unit_cost)
          : Number(inv?.avg_unit_cost || 0)
      return sum + qty * unitCost
    }, 0)
  )
}
