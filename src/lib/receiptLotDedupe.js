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
  for (const r of rows || []) (grnNoOf(r) ? grnRows : noGrnRows).push(r)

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
export function receiptTotalValue(rows) {
  return (rows || [])
    .filter((r) => r.lot_type !== 'adjustment' && r.lot_type !== 'migration')
    .reduce((s, r) => s + Number(r.qty_received) * Number(r.unit_cost), 0)
}
