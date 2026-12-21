import { supabase } from './supabase.js'

const keyOf = (name) => String(name || '').trim().toLowerCase()

// rows: purchase_order_items with po.order_date. Newest PO with a price > 0 wins per item name.
export function pickLastPrices(rows) {
  const best = new Map()
  for (const r of rows || []) {
    const price = Number(r.unit_price)
    if (!(price > 0)) continue
    const date = r.po?.order_date || ''
    const k = keyOf(r.item_name)
    const cur = best.get(k)
    if (!cur || date > cur.date) best.set(k, { date, price })
  }
  return new Map([...best].map(([k, v]) => [k, v.price]))
}

// reference only: never use it to value stock (stock is valued at avg_unit_cost)
export async function fetchLastPurchasePrices(itemNames) {
  const names = [...new Set((itemNames || []).map((n) => String(n || '').trim()).filter(Boolean))]
  if (!names.length) return new Map()
  const { data, error } = await supabase
    .from('purchase_order_items')
    .select('item_name, unit_price, po:purchase_orders!inner(order_date, status)')
    .in('item_name', names)
    .neq('po.status', 'cancelled')
  if (error) return new Map()
  return pickLastPrices(data)
}

export const lastPriceKey = keyOf
