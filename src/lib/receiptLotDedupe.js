const grnNoOf = (r) => {
  const gri = Array.isArray(r.goods_receipt_items) ? r.goods_receipt_items[0] : r.goods_receipt_items
  return gri?.goods_receipts?.grn_no || ''
}
const itemIdOf = (r) =>
  r.inventory_items?.id || r.item_id || r.inventory_items?.item_code || r.inventory_items?.item_name || ''
const dayOf = (r) => (r.received_date || '').slice(0, 10)
const qtyOf = (r) => Math.round(Number(r.qty_received || 0))
const costOf = (r) => Math.round(Number(r.unit_cost || 0) * 100) / 100

// GRN lots first (deduped by GRN+item+qty), then lots with no GRN (direct stock-in).
// A no-GRN lot is dropped only when a GRN lot matches on day, item, qty AND unit cost.
export function dedupeReceiptLots(rows) {
  const grnRows = []
  const noGrnRows = []
  // borrowed goods (244) are not receipts: the ยืม-คืน tab lists them
  for (const r of (rows || []).filter((x) => x.lot_type !== 'borrow')) (grnNoOf(r) ? grnRows : noGrnRows).push(r)

  const seenGrn = new Set()
  const cleanGrn = grnRows.filter((r) => {
    const key = `${grnNoOf(r)}_${itemIdOf(r)}_${qtyOf(r)}`
    if (seenGrn.has(key)) return false
    seenGrn.add(key)
    return true
  })

  const seenGhost = new Set()
  const cleanNoGrn = noGrnRows.filter((r) => {
    const dupOfGrn = cleanGrn.some(
      (g) => dayOf(g) === dayOf(r) && itemIdOf(g) === itemIdOf(r) && qtyOf(g) === qtyOf(r) && costOf(g) === costOf(r)
    )
    if (dupOfGrn) return false
    const key = `${dayOf(r)}_${itemIdOf(r)}_${qtyOf(r)}_${costOf(r)}`
    if (seenGhost.has(key)) return false
    seenGhost.add(key)
    return true
  })

  return [...cleanGrn, ...cleanNoGrn]
}

// Real receipts only: stock returns/scraps (adjustment) and opening balances (migration) are not purchases.
export const isRealReceipt = (r) => r.lot_type !== 'adjustment' && r.lot_type !== 'migration'

export function receiptTotalValue(rows) {
  return (rows || [])
    .filter(isRealReceipt)
    .reduce((s, r) => s + Number(r.qty_received) * Number(r.unit_cost), 0)
}

// Journal number of a lot that did not come from a PO. `jvs` = STK-IN and MANUAL journals that have a reference_id.
// A direct stock-in journal points at the lot (177), the opening stock journal points at the item (209).
export function withLotJournals(lots, jvs) {
  const key = (type, id) => `${type}:${id}`
  const noOf = new Map((jvs || []).map((j) => [key(j.reference_type, j.reference_id), j.entry_no]))
  return (lots || []).map((r) => ({
    ...r,
    jv_no: noOf.get(r.lot_type === 'migration' ? key('MANUAL', r.item_id) : key('STK-IN', r.id)) || null,
  }))
}

// view 'accounting': only lots that posted a journal: PO receipts (grn_item_id set) and adjustments (adjust_stock posts a JV).
// Direct stock-in and opening lots with a journal (jv_no, see withLotJournals) count too.
// source: 'all' | 'receipt' (real receipts) | 'adjustment' | 'migration'.
export function filterReceiptView(rows, { view = 'business', source = 'all' } = {}) {
  return (rows || []).filter((r) => {
    if (view === 'accounting' && !r.grn_item_id && !r.jv_no && r.lot_type !== 'adjustment') return false
    if (source === 'all') return true
    if (source === 'receipt') return isRealReceipt(r)
    return r.lot_type === source
  })
}
