// Turns the rows of the trial_balance RPC (235) into the six money columns of a trial balance.
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100
const COLS = ['openDr', 'openCr', 'debit', 'credit', 'closeDr', 'closeCr']

/** A net amount (debit - credit) sits on one side only. */
const sides = (net) => [Math.max(net, 0), Math.max(-net, 0)]

/** Returns { rows, totals, difference }; difference = closing debit - closing credit, 0 when the books balance. */
export function buildTrialBalance(raw = []) {
  const rows = raw.map((r) => {
    const [openDr, openCr] = sides(r2(r.opening))
    const [closeDr, closeCr] = sides(r2(Number(r.opening) + Number(r.debit) - Number(r.credit)))
    return {
      id: r.account_id || 'none',
      code: r.account_code || '-',
      name: r.account_name || 'ไม่ระบุบัญชี',
      openDr, openCr, debit: r2(r.debit), credit: r2(r.credit), closeDr, closeCr,
    }
  })
  const totals = Object.fromEntries(COLS.map((c) => [c, r2(rows.reduce((s, r) => s + r[c], 0))]))
  return { rows, totals, difference: r2(totals.closeDr - totals.closeCr) }
}
