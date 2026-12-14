// AP summary grouped by purchase order or by vendor/contractor.
import { isCancelledStatus } from './projectFinancials.js'
import { isApAwaitingReceipt } from './apLedger.js'

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100

export const apVendorName = (ap) => ap?.vendor_name || ap?.vendors?.vendor_name || 'ไม่ระบุผู้ขาย'
export const apRemaining = (ap) => Number(ap?.remaining_amount ?? (Number(ap?.total_debt || 0) - Number(ap?.paid_amount || 0)))

/**
 * by: 'po' | 'vendor'. asOf (YYYY-MM-DD) marks overdue = unpaid past due_date.
 * receivedPoIds: Set of PO ids with a goods receipt (null = unknown, nothing is held back). An AP row of a PO with no receipt is a
 * commitment, as on the accounting dashboard: the PO view keeps it as a group flagged awaiting (left out of apTotals), the vendor view leaves it out.
 */
export function groupAp(list = [], { by = 'po', asOf = '', receivedPoIds = null } = {}) {
  const groups = new Map()
  for (const ap of list) {
    if (isCancelledStatus(ap?.status)) continue
    const awaiting = isApAwaitingReceipt(ap, receivedPoIds)
    if (awaiting && by === 'vendor') continue
    const po = ap.purchase_orders
    const key = by === 'vendor'
      ? (ap.vendor_id || apVendorName(ap))
      : (po?.id || ap.po_id || `doc:${ap.invoice_no || ap.id}`)
    const g = groups.get(key) || {
      key,
      label: by === 'vendor' ? apVendorName(ap) : (po?.po_no || ap.po_no || ap.invoice_no || '-'),
      po_id: by === 'po' ? (po?.id || ap.po_id || null) : null,
      poStatus: by === 'po' ? (po?.status || '') : '',
      awaiting,
      vendor: apVendorName(ap),
      project: po?.projects?.project_code || 'ส่วนกลาง',
      count: 0, total: 0, paid: 0, remaining: 0, overdue: 0,
    }
    const rem = Math.max(0, apRemaining(ap))
    g.count += 1
    g.total = r2(g.total + Number(ap.total_debt || 0))
    g.paid = r2(g.paid + Number(ap.paid_amount || 0))
    g.remaining = r2(g.remaining + rem)
    if (asOf && ap.due_date && ap.due_date < asOf) g.overdue = r2(g.overdue + rem)
    groups.set(key, g)
  }
  return [...groups.values()].sort((a, b) => b.remaining - a.remaining)
}

export function apTotals(groups = []) {
  return groups.filter((g) => !g.awaiting).reduce(
    (t, g) => ({ total: r2(t.total + g.total), paid: r2(t.paid + g.paid), remaining: r2(t.remaining + g.remaining), overdue: r2(t.overdue + g.overdue) }),
    { total: 0, paid: 0, remaining: 0, overdue: 0 }
  )
}

/** What the reports leave out: count and remaining of unpaid AP rows whose PO has no receipt yet. */
export function apAwaitingSummary(list = [], receivedPoIds = null) {
  let count = 0
  let remaining = 0
  for (const ap of list) {
    if (isCancelledStatus(ap?.status) || !isApAwaitingReceipt(ap, receivedPoIds)) continue
    const rem = Math.max(0, apRemaining(ap))
    if (rem <= 0.01) continue // nothing left to pay, nothing left out
    count += 1
    remaining = r2(remaining + rem)
  }
  return { count, remaining }
}
