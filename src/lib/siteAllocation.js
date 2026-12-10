// Staff site days per month -> % per person per site, and office-cost allocation to projects.
// A log row: { staff_id, month: 'YYYY-MM', project_id (null = office), days }.
import { isCancelledStatus } from './projectFinancials.js'

export const STAFF_DIVISIONS = ['โยธา', 'โซล่าเซลล์', 'ออฟฟิศ']
export const OFFICE = 'office'
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100
const siteKey = (l) => l.project_id || OFFICE

/** { [staff_id]: { total, sites: { [siteKey]: { days, pct } } } } */
export function personShares(logs = []) {
  const out = {}
  for (const l of logs) {
    const p = (out[l.staff_id] ||= { total: 0, sites: {} })
    const s = (p.sites[siteKey(l)] ||= { days: 0, pct: 0 })
    s.days = r2(s.days + Number(l.days || 0))
    p.total = r2(p.total + Number(l.days || 0))
  }
  for (const p of Object.values(out)) for (const s of Object.values(p.sites)) s.pct = p.total ? r2((s.days / p.total) * 100) : 0
  return out
}

/** All staff together: { total, sites: { [siteKey]: { days, pct } } } */
export function siteShares(logs = []) {
  return personShares(logs.map((l) => ({ ...l, staff_id: 'all' }))).all || { total: 0, sites: {} }
}

/** Office cost basis: pre-VAT amount of non-cancelled, non-asset expenses with no project. */
export function officeCost(expenses = []) {
  return r2(
    expenses
      .filter((e) => !e.project_id && !isCancelledStatus(e.status) && !e.is_asset)
      .reduce((s, e) => s + Number(e.subtotal ?? e.total_amount ?? 0), 0)
  )
}

/**
 * Splits cost over sites by staff-day share. Office days keep their part (not charged to a project).
 * Rounding remainder goes to the largest share so parts sum to the cost.
 */
export function allocateOfficeCost(cost, logs = []) {
  const { total, sites } = siteShares(logs)
  if (!total || !cost) return []
  const rows = Object.entries(sites)
    .map(([key, s]) => ({ key, days: s.days, pct: s.pct, amount: r2((cost * s.days) / total) }))
    .sort((a, b) => b.days - a.days)
  const diff = r2(cost - rows.reduce((s, r) => s + r.amount, 0))
  if (rows.length && diff) rows[0].amount = r2(rows[0].amount + diff)
  return rows
}

/**
 * Each person's salary split over their own sites by their day share.
 * salaries: { [staff_id]: amount }. A person with no logged days stays all in office.
 * Returns [{ key, amount }] sorted by amount; parts sum to the salary total.
 */
export function allocateSalaries(salaries = {}, logs = []) {
  const shares = personShares(logs)
  const sums = {}
  for (const [staffId, raw] of Object.entries(salaries)) {
    const amount = r2(raw)
    if (!amount) continue
    const sites = Object.entries(shares[staffId]?.sites || { [OFFICE]: { days: 1 } })
    const total = sites.reduce((s, [, x]) => s + x.days, 0)
    let left = amount
    sites.forEach(([key, x], i) => {
      const part = i === sites.length - 1 ? left : r2((amount * x.days) / total)
      left = r2(left - part)
      sums[key] = r2((sums[key] || 0) + part)
    })
  }
  return Object.entries(sums).map(([key, amount]) => ({ key, amount })).sort((a, b) => b.amount - a.amount)
}
