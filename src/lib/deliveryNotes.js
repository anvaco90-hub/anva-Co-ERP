// Sales delivery notes (ใบส่งสินค้า): partial deliveries against quotation items.
import { isCancelledStatus } from './projectFinancials.js'

const n = (v) => Number(v) || 0

/** Quotation items with delivered (live notes only) and remaining quantity. */
export function deliveryBalance(items = [], notes = []) {
  const delivered = {}
  for (const dn of notes.filter((d) => !isCancelledStatus(d.status))) {
    for (const it of dn.items || []) delivered[it.quotation_item_id] = n(delivered[it.quotation_item_id]) + n(it.quantity)
  }
  return items.map((it) => {
    const d = n(delivered[it.id])
    return { ...it, delivered: d, remaining: Math.max(0, n(it.quantity) - d) }
  })
}

/** Lines to save: only qty > 0; error when any exceeds what is left. */
export function deliveryLines(balance = [], qtyById = {}) {
  const lines = []
  const errors = []
  for (const it of balance) {
    const q = n(qtyById[it.id])
    if (q <= 0) continue
    if (q > it.remaining + 1e-9) errors.push(`${it.item_name}: ส่งได้อีกไม่เกิน ${it.remaining}`)
    lines.push({ quotation_item_id: it.id, item_name: it.item_name, description: it.description || null, unit: it.unit || null, quantity: q })
  }
  if (!lines.length && !errors.length) errors.push('ระบุจำนวนที่ส่งอย่างน้อย 1 รายการ')
  return { lines, errors }
}
