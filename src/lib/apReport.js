// AP summary grouped by purchase order or by vendor/contractor.
import { isCancelledStatus } from './projectFinancials.js'

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100

export const apVendorName = (ap) => ap?.vendor_name || ap?.vendors?.vendor_name || 'ไม่ระบุผู้ขาย'
export const apRemaining = (ap) => Number(ap?.remaining_amount ?? (Number(ap?.total_debt || 0) - Number(ap?.paid_amount || 0)))

/** by: 'po' | 'vendor'. asOf (YYYY-MM-DD) marks overdue = unpaid past due_date. */
export function groupAp(list = [], { by = 'po', asOf = '' } = {}) {
  const groups = new Map()
  for (const ap of list) {
    if (isCancelledStatus(ap?.status)) continue
    const po = ap.purchase_orders
    const key = by === 'vendor'
      ? (ap.vendor_id || apVendorName(ap))
      : (po?.id || ap.po_id || `doc:${ap.invoice_no || ap.id}`)
    const g = groups.get(key) || {
      key,
      label: by === 'vendor' ? apVendorName(ap) : (po?.po_no || ap.po_no || ap.invoice_no || '-'),
      po_id: by === 'po' ? (po?.id || ap.po_id || null) : null,
      poStatus: by === 'po' ? (po?.status || '') : '',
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
  return groups.reduce(
    (t, g) => ({ total: r2(t.total + g.total), paid: r2(t.paid + g.paid), remaining: r2(t.remaining + g.remaining), overdue: r2(t.overdue + g.overdue) }),
    { total: 0, paid: 0, remaining: 0, overdue: 0 }
  )
}
