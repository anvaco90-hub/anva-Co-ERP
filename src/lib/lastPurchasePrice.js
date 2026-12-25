import { supabase } from './supabase.js'
import { round2 } from './tax.js'

const keyOf = (name) => String(name || '').trim().toLowerCase()

// rows: purchase_order_items with their po. Newest PO with a price > 0 wins per item name. Prices are before VAT.
export function pickLastPrices(rows) {
  const best = new Map()
  for (const r of rows || []) {
    const vatRate = r.po?.tax_type === 'vat_included' ? Number(r.po.vat_rate ?? 7) : 0
    const price = round2(Number(r.unit_price) / (1 + vatRate / 100))
    if (!(price > 0)) continue
    const date = r.po?.order_date || ''
    const at = Date.parse(r.po?.created_at) || 0
    const k = keyOf(r.item_name)
    const cur = best.get(k)
    if (!cur || date > cur.date || (date === cur.date && at > cur.at)) best.set(k, { date, at, price })
  }
  return new Map([...best].map(([k, v]) => [k, v.price]))
}

// reference only: never use it to value stock (stock is valued by lot)
export async function fetchLastPurchasePrices(itemNames) {
  const names = [...new Set((itemNames || []).map((n) => String(n || '').trim()).filter(Boolean))]
  if (!names.length) return new Map()
  const { data, error } = await supabase
    .from('purchase_order_items')
    .select('item_name, unit_price, po:purchase_orders!inner(order_date, created_at, status, tax_type, vat_rate)')
    .in('item_name', names)
    .neq('po.status', 'cancelled')
  if (error) return new Map()
  return pickLastPrices(data)
}

export const lastPriceKey = keyOf

/** Suggested price of a store item, before VAT: what was paid last (kept by migration 225); an item that was never bought shows the cost it was entered with. */
export const lastPriceOf = (item) => Number(item?.last_unit_cost ?? item?.avg_unit_cost ?? 0)
