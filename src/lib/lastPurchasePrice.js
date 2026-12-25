import { supabase, fetchAll } from './supabase.js'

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

// lots of goods that were bought (purchase order or direct receipt), before VAT like the stock value
export function pickLastReceiptPrices(lots) {
  const best = new Map()
  for (const l of lots || []) {
    const price = Number(l.unit_cost)
    if (!(price > 0)) continue
    const cur = best.get(l.item_id)
    const newer = !cur || l.received_date > cur.date || (l.received_date === cur.date && new Date(l.created_at) > cur.at)
    if (newer) best.set(l.item_id, { date: l.received_date, at: new Date(l.created_at), price })
  }
  return new Map([...best].map(([k, v]) => [k, v.price]))
}

// shortcut: reads every receipt lot, move it to a view when receipts reach some ten thousand
export async function fetchLastReceiptPrices() {
  const { data, error } = await fetchAll(() => supabase
    .from('stock_lots')
    .select('item_id, unit_cost, received_date, created_at')
    .eq('lot_type', 'receipt'))
  return error ? null : pickLastReceiptPrices(data)
}

/** What was paid last; an item that was never bought shows the cost it was entered with. null = not loaded. */
export const lastPriceOf = (item, prices) => (prices ? prices.get(item.id) ?? Number(item.avg_unit_cost || 0) : null)
