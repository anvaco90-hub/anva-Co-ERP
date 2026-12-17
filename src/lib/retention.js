// Contractor work with a held retention (ค่าประกันงาน).
// total = work + VAT 7% (optional) - WHT 3% (optional); retention is held back from total and paid on its due date.
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100

export function calcRetention({ contract_amount, vat_enabled, wht_enabled, retention_rate, retention_amount }) {
  const subtotal = r2(contract_amount)
  const vat = vat_enabled ? r2(subtotal * 0.07) : 0
  const wht = wht_enabled ? r2(subtotal * 0.03) : 0
  const total = r2(subtotal + vat - wht)
  // typed amount wins; else rate % of the work amount
  const retention = retention_amount !== '' && retention_amount != null ? r2(retention_amount) : r2((subtotal * (Number(retention_rate) || 0)) / 100)
  return { subtotal, vat, wht, total, retention, workPayable: r2(total - retention) }
}

/** Pre-VAT project cost of each payment (net cash): work amount / net total, rounded on the running total. */
export function retentionPaymentCosts(header, payments = []) {
  const { subtotal, total } = calcRetention(header)
  const k = total > 0 ? subtotal / total : 1
  let paid = 0
  return payments.map((p) => {
    const before = r2(paid * k)
    paid = r2(paid + r2(p.amount))
    return r2(r2(paid * k) - before)
  })
}

/** Paid / remaining split by payment kind: 'work' pays the work part, 'retention' releases the held amount. */
export function retentionBalances(calc, payments = []) {
  const sum = (k) => r2(payments.filter((p) => (p.kind || 'work') === k).reduce((s, p) => s + Number(p.amount || 0), 0))
  const paidWork = sum('work')
  const paidRetention = sum('retention')
  return {
    paidWork,
    paidRetention,
    paid: r2(paidWork + paidRetention),
    workLeft: r2(calc.workPayable - paidWork),
    retentionLeft: r2(calc.retention - paidRetention),
    left: r2(calc.total - paidWork - paidRetention),
  }
}

/** Retention due-date reminder: within 30 days, on the day, or overdue; null otherwise or once released. */
export function retentionReminder(dueIso, todayIso, retentionLeft) {
  if (!dueIso || !(retentionLeft > 0.005)) return null
  const days = Math.round((Date.parse(dueIso) - Date.parse(todayIso)) / 86400000)
  if (days < 0) return { level: 'overdue', days }
  if (days === 0) return { level: 'today', days }
  return days <= 30 ? { level: 'due_soon', days } : null
}
