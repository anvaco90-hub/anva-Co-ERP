import { isCancelledStatus } from './projectFinancials.js'

// An AP row made for a PO with no goods receipt yet is a commitment, not a payable (the GL books the payable at the first receipt).
// receivedPoIds: Set of PO ids that have a receipt; null while it is still loading, so nothing is hidden by mistake.
export function isApAwaitingReceipt(item, receivedPoIds) {
  return Boolean(item?.po_id) && receivedPoIds instanceof Set && !receivedPoIds.has(item.po_id)
}

/** KPI totals of the AP list: rows awaiting a receipt stay in the list (a deposit is paid from them) but not in the totals. */
export function apKpiTotals(list = [], receivedPoIds = null) {
  let debt = 0
  let remaining = 0
  for (const item of list) {
    if (isCancelledStatus(item.status)) continue
    if (isApAwaitingReceipt(item, receivedPoIds)) continue
    debt += Number(item.total_debt || 0)
    remaining += Number(item.remaining_amount || 0)
  }
  return { debt: Math.round(debt * 100) / 100, remaining: Math.round(remaining * 100) / 100 }
}
