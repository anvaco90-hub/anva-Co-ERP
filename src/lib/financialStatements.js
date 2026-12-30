// Turns RPC rows into the printed lines of an income statement (237) and a balance sheet (trial_balance, 235).
// Accounts are grouped by code, the same rule as the year-end closing (236): category spellings differ on hand-made accounts.
// A line is { type: 'head' | 'row' | 'total' | 'grand', code, name, amount }.
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100
const sum = (rows) => r2(rows.reduce((s, r) => s + r.amount, 0))
const head = (name) => ({ type: 'head', code: '', name })
const total = (name, amount, type = 'total') => ({ type, code: '', name, amount })

/** Heading, accounts and subtotal of one group; nothing for an empty group. */
const section = (name, rows) => (rows.length ? [head(name), ...rows, total(`รวม${name}`, sum(rows))] : [])

/** Rows whose code matches, as lines; sign -1 turns a debit balance into a credit one. Zero accounts are left out. */
const pick = (rows, pattern, sign = 1) =>
  rows
    .filter((r) => pattern.test(r.account_code || ''))
    .map((r) => ({ type: 'row', code: r.account_code || '-', name: r.account_name || 'ไม่ระบุบัญชี', amount: r2(sign * r.net) }))
    .filter((r) => r.amount !== 0)

/** raw = rows of income_statement, amount = credit - debit. */
export function buildIncomeStatement(raw = []) {
  const rows = raw.map((r) => ({ ...r, net: Number(r.amount) }))
  const revenue = pick(rows, /^4[01]/)
  const cost = pick(rows, /^5[01]/, -1)
  const other = pick(rows, /^4[2-9]/)
  const expense = pick(rows, /^(5[2-9]|[6-9])/, -1)
  const gross = r2(sum(revenue) - sum(cost))
  const net = r2(gross + sum(other) - sum(expense))
  const lines = [
    ...section('รายได้จากการขายและบริการ', revenue),
    ...section('ต้นทุนขายและบริการ', cost),
    total('กำไร (ขาดทุน) ขั้นต้น', gross, 'grand'),
    ...section('รายได้อื่น', other),
    ...section('ค่าใช้จ่ายในการขายและบริหาร', expense),
    total('กำไร (ขาดทุน) สุทธิ', net, 'grand'),
  ]
  return { lines: rows.length ? lines : [], net }
}

/**
 * raw = rows of trial_balance(null, to). Income and cost not closed yet are one line under equity; a year-end closing
 * moves them into 3210-01. difference = assets - (liabilities + equity), 0 when the books balance.
 */
export function buildBalanceSheet(raw = []) {
  const rows = raw.map((r) => ({ ...r, net: Number(r.opening) + Number(r.debit) - Number(r.credit) }))
  const current = pick(rows, /^1[0-4]/)
  const fixed = pick(rows, /^1[5-9]/)
  const unknown = pick(rows, /^(?!1\d|[2-9])/)
  const shortDebt = pick(rows, /^2[01]/, -1)
  const longDebt = pick(rows, /^2(?![01])/, -1)
  const equity = pick(rows, /^3/, -1)
  const open = sum(pick(rows, /^[4-9]/, -1))
  if (open !== 0) equity.push({ type: 'row', code: '', name: 'กำไร (ขาดทุน) ที่ยังไม่ปิดบัญชี', amount: open })

  const assets = r2(sum(current) + sum(fixed) + sum(unknown))
  const claims = r2(sum(shortDebt) + sum(longDebt) + sum(equity))
  const lines = [
    ...section('สินทรัพย์หมุนเวียน', current),
    ...section('สินทรัพย์ไม่หมุนเวียน', fixed),
    ...section('รายการที่ไม่จัดหมวด', unknown),
    total('รวมสินทรัพย์', assets, 'grand'),
    ...section('หนี้สินหมุนเวียน', shortDebt),
    ...section('หนี้สินไม่หมุนเวียน', longDebt),
    ...section('ส่วนของผู้ถือหุ้น', equity),
    total('รวมหนี้สินและส่วนของผู้ถือหุ้น', claims, 'grand'),
  ]
  return { lines: rows.length ? lines : [], assets, claims, difference: r2(assets - claims) }
}
