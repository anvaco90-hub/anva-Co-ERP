// Fleet card (fuel) entries: summaries per plate and per division over a month range.
export const FLEET_DIVISIONS = ['โยธา', 'โซล่าเซลล์', 'ออฟฟิศ']

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100

/** Rows whose transaction_date month (YYYY-MM) is within [fromMonth, toMonth], inclusive. */
export function inMonthRange(rows = [], fromMonth, toMonth) {
  return rows.filter((r) => {
    const m = String(r.transaction_date || '').slice(0, 7)
    return m && (!fromMonth || m >= fromMonth) && (!toMonth || m <= toMonth)
  })
}

/** [{ key, amount, count }] sorted by amount desc; rows without a key go under fallback. */
export function sumBy(rows = [], key, fallback = 'ไม่ระบุ') {
  const map = new Map()
  for (const r of rows) {
    const k = String(r[key] || '').trim() || fallback
    const cur = map.get(k) || { key: k, amount: 0, count: 0 }
    cur.amount = r2(cur.amount + Number(r.amount || 0))
    cur.count += 1
    map.set(k, cur)
  }
  return [...map.values()].sort((a, b) => b.amount - a.amount)
}

/** Plate x month grid for a range: { months: ['YYYY-MM'...], rows: [{ key, byMonth: {m: amt}, total }] } */
export function plateByMonth(rows = [], fromMonth, toMonth) {
  const months = []
  if (fromMonth && toMonth && fromMonth <= toMonth) {
    let [y, m] = fromMonth.split('-').map(Number)
    for (let guard = 0; guard < 120; guard++) {
      const k = `${y}-${String(m).padStart(2, '0')}`
      months.push(k)
      if (k === toMonth) break
      m += 1
      if (m > 12) { m = 1; y += 1 }
    }
  }
  const grid = new Map()
  for (const r of inMonthRange(rows, fromMonth, toMonth)) {
    const k = String(r.vehicle_plate || '').trim() || 'ไม่ระบุ'
    const g = grid.get(k) || { key: k, byMonth: {}, total: 0 }
    const m = String(r.transaction_date).slice(0, 7)
    g.byMonth[m] = r2((g.byMonth[m] || 0) + Number(r.amount || 0))
    g.total = r2(g.total + Number(r.amount || 0))
    grid.set(k, g)
  }
  return { months, rows: [...grid.values()].sort((a, b) => b.total - a.total) }
}
