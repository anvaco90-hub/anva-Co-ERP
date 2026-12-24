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

/** Columns officeCost needs from `expenses`. */
export const OFFICE_EXPENSE_COLUMNS =
  'expense_date, status, is_asset, project_id, journal_entries(accounting_status, journal_entry_lines(debit, credit, chart_of_accounts(account_code)))'

/**
 * Office cost basis: what live, non-asset expenses with no project have in cost accounts (5xxx) of their approved journal.
 * Read from the journal, so the allocation never moves more out of an account than was booked there.
 * { total, byAccount: { [code]: amount }, count, unposted } - unposted = expenses without an approved journal, not in total.
 */
export function officeCost(expenses = []) {
  const byAccount = {}
  let count = 0
  let unposted = 0
  for (const e of expenses) {
    if (e.project_id || isCancelledStatus(e.status) || e.is_asset) continue
    const jv = e.journal_entries
    if (jv?.accounting_status !== 'อนุมัติแล้ว') { unposted++; continue }
    const lines = (jv.journal_entry_lines || []).filter((l) => l.chart_of_accounts?.account_code?.startsWith('5'))
    if (lines.length) count++
    for (const l of lines) {
      const code = l.chart_of_accounts.account_code
      byAccount[code] = r2((byAccount[code] || 0) + Number(l.debit || 0) - Number(l.credit || 0))
    }
  }
  return { total: r2(Object.values(byAccount).reduce((s, n) => s + n, 0)), byAccount, count, unposted }
}

/**
 * Splits each account's cost over sites by staff-day share. Office days keep their part (not charged to a project).
 * Rounding remainder goes to the largest share so the parts of an account sum to its cost.
 * byAccount: officeCost().byAccount. Returns [{ key, days, pct, amount, accounts: { [code]: amount } }].
 */
export function allocateOfficeCost(byAccount = {}, logs = []) {
  const { total, sites } = siteShares(logs)
  const costs = Object.entries(byAccount).filter(([, cost]) => cost)
  if (!total || !costs.length) return []
  const rows = Object.entries(sites)
    .map(([key, s]) => ({ key, days: s.days, pct: s.pct, amount: 0, accounts: {} }))
    .sort((a, b) => b.days - a.days)
  for (const [code, cost] of costs) {
    for (const r of rows) r.accounts[code] = r2((cost * r.days) / total)
    const diff = r2(cost - rows.reduce((s, r) => s + r.accounts[code], 0))
    rows[0].accounts[code] = r2(rows[0].accounts[code] + diff)
  }
  for (const r of rows) r.amount = r2(Object.values(r.accounts).reduce((s, n) => s + n, 0))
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
