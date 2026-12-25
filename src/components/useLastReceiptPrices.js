import { useEffect, useState } from 'react'
import { fetchLastReceiptPrices } from '../lib/lastPurchasePrice'

/** Map item id -> last purchase price; null until loaded or when the load failed. Pass the item list: it loads again with it. */
export function useLastReceiptPrices(items) {
  const [prices, setPrices] = useState(null)
  useEffect(() => {
    if (!items?.length) return
    let alive = true
    fetchLastReceiptPrices().then((m) => { if (alive) setPrices(m) })
    return () => { alive = false }
  }, [items])
  return prices
}
