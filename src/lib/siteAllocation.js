// Staff site days per month -> % per person per site (salaries), and office-cost allocation to projects by contract value.
// A log row: { staff_id, month: 'YYYY-MM', project_id (null = office), days }.
import { isCancelledStatus } from './projectFinancials.js'
import { contractOf } from './jobCostSheet.js'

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

/** The project's own dates cover some day of the month ('YYYY-MM'). An extension of the contract moves its end. */
export function runsInMonth(project, month) {
  const end = [project.end_date, project.contract_extension_end].filter(Boolean).sort().at(-1)
  return Boolean(project.start_date && end) && project.start_date.slice(0, 7) <= month && end.slice(0, 7) >= month
}

/**
 * Why site days or salaries cannot be saved in this month ('YYYY-MM'), or '' when they can. A wrong year still lands
 * in the project total but never in the monthly report. projects: those with days in the month; a date not set is not checked.
 */
export function wrongMonthReason(month, today, projects = []) {
  if (month > today.slice(0, 7)) return `เดือน ${month} ยังมาไม่ถึง ตรวจสอบเดือนและปีอีกครั้ง`
  const p = projects.find((x) => {
    const end = [x.end_date, x.contract_extension_end].filter(Boolean).sort().at(-1)
    return (x.start_date && x.start_date.slice(0, 7) > month) || (end && end.slice(0, 7) < month)
  })
  return p ? `เดือน ${month} อยู่นอกช่วงเวลาของโครงการ ${p.project_name} ตรวจสอบเดือน หรือแก้วันที่ในโครงการก่อน` : ''
}

/**
 * Who shares the office cost of a month: projects running in it, weighted by contract value before VAT (owner decision 2026-12-29).
 * projects: rows with their `quotations`. Returns { values: [{ key, value }], skipped: [project] };
 * skipped = projects that would share but miss their dates (while in progress) or their contract value.
 */
export function officeShareValues(projects = [], month) {
  const values = []
  const skipped = []
  for (const p of projects) {
    if (isCancelledStatus(p.status)) continue
    const dated = Boolean(p.start_date && (p.end_date || p.contract_extension_end))
    if (!runsInMonth(p, month)) {
      if (!dated && p.status === 'in_progress') skipped.push(p)
      continue
    }
    const value = contractOf(p, p.quotations).subtotal
    if (value > 0) values.push({ key: p.id, value })
    else skipped.push(p)
  }
  return { values, skipped }
}

/**
 * Splits each account's cost over projects by value. All of it goes to projects; with no project it stays in the office.
 * Rounding remainder goes to the largest share so the parts of an account sum to its cost.
 * byAccount: officeCost().byAccount. values: officeShareValues().values. Returns [{ key, value, pct, amount, accounts: { [code]: amount } }].
 */
export function allocateOfficeCost(byAccount = {}, values = []) {
  const total = values.reduce((s, v) => s + v.value, 0)
  const costs = Object.entries(byAccount).filter(([, cost]) => cost)
  if (!total || !costs.length) return []
  const rows = values
    .map(({ key, value }) => ({ key, value, pct: r2((value / total) * 100), amount: 0, accounts: {} }))
    .sort((a, b) => b.value - a.value)
  for (const [code, cost] of costs) {
    for (const r of rows) r.accounts[code] = r2((cost * r.value) / total)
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
