import { round2 } from './tax.js'

/** Remaining lots from stock_balance_at (223), grouped per item, oldest first. */
export function balanceByItem(lots = []) {
  const map = {}
  for (const l of lots) {
    const it = (map[l.item_id] ||= { qty: 0, value: 0, lots: [] })
    const qty = Number(l.qty) || 0
    const value = Number(l.value) || 0
    it.qty = round2(it.qty + qty)
    it.value = round2(it.value + value)
    it.lots.push({ lotId: l.lot_id, receivedDate: l.received_date, qty, value, unitCost: qty ? round2(value / qty) : 0 })
  }
  for (const it of Object.values(map)) it.lots.sort((a, b) => String(a.receivedDate).localeCompare(String(b.receivedDate)))
  return map
}

/** The item list as it stood at the balance date; stock of an item that is no longer in the list still gets a row. */
export function itemsAtBalance(items, byItem) {
  const known = new Set(items.map((i) => i.id))
  const removed = Object.keys(byItem).filter((id) => !known.has(id))
    .map((id) => ({ id, item_code: '-', item_name: 'วัสดุที่ถูกลบแล้ว', is_active: false }))
  return [...items, ...removed].map((i) => ({ ...i, qty_on_hand: byItem[i.id]?.qty ?? 0 }))
}

/** Dates are YYYY-MM-DD. end null = the current balance. startDate = the day lot costing began. */
export function balanceDate({ end, today, startDate }) {
  const isFuture = Boolean(end) && end > today
  const date = !end || isFuture ? today : end
  return { date, isFuture, beforeStart: Boolean(startDate) && date < startDate }
}

/** Store value against account 1140-01; null when the user may not see the books. */
export function bookComparison(stockValue, gl) {
  if (!gl) return null
  const pending = round2(Number(gl.pending) || 0)
  const book = round2((Number(gl.approved) || 0) + pending)
  return { book, pending, difference: round2(stockValue - book) }
}
