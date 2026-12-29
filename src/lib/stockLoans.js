import { supabase, fetchAll } from './supabase.js'
import { rpcErrorText } from './rpcErrors.js'

/** in = we borrow, out = we lend (stock_loans.direction, migration 244). */
export const LOAN_DIRECTION = { in: 'ยืมเข้า', out: 'ให้ยืม' }
export const BRANCH_PARTY = 'สาขาหาดใหญ่' // the database writes the same name

const sum = (rows, pick) => rows.reduce((s, r) => s + (Number(pick(r)) || 0), 0)

/** Loan row with its embedded lines, returns and shortage rows -> amounts and status. `today` is YYYY-MM-DD. */
export function loanView(loan, today) {
  const active = (loan.stock_loan_returns || []).filter((r) => !r.cancelled_at)
  const waiting = loan.direction === 'in' && !loan.received_date // borrowed goods not here yet: nothing in stock, nothing owed (245)
  const all = (loan.stock_loan_items || []).map((l) => {
    const mine = active.filter((r) => r.loan_item_id === l.id)
    const returned = sum(mine.filter((r) => r.kind !== 'lost'), (r) => r.quantity)
    const lost = sum(mine.filter((r) => r.kind === 'lost'), (r) => r.quantity)
    // `|| 0` turns -0 into 0
    const shortage = -sum((loan.stock_loan_lots || []).filter((m) => m.is_shortage && m.loan_item_id === l.id), (m) => m.qty) || 0
    return { ...l, quantity: Number(l.quantity), returned, lost, owed: waiting ? 0 : Number(l.quantity) - returned - lost, shortage }
  })
  const lines = all.filter((l) => l.quantity > 0) // a removed line stays in the database with quantity 0
  const owed = sum(lines, (l) => l.owed)
  const late = Boolean(loan.due_date) && loan.due_date < today
  const status = loan.cancelled_at ? 'cancelled' : waiting ? 'waiting' : owed <= 0 ? 'closed' : late ? 'overdue' : 'open'
  return {
    ...loan, lines, owed, status,
    qty: sum(lines, (l) => l.quantity),
    returned: sum(lines, (l) => l.returned),
    lost: sum(lines, (l) => l.lost), // lent goods that are not coming back
    shortLines: all.filter((l) => l.shortage > 0), // removed lines too: their stock still has to be counted
    shortage: sum(all, (l) => l.shortage),
    overdueDays: status === 'overdue' ? Math.round((Date.parse(today) - Date.parse(loan.due_date)) / 86400000) : 0,
  }
}

/** What is still owed per item: in = we owe others, out = others owe us. Used goods are still owed, so `in` can exceed the stock. */
export function owedByItem(loans = []) {
  const map = {}
  for (const loan of loans) {
    if (loan.cancelled_at) continue
    for (const l of loanView(loan, '').lines) {
      if (l.owed > 0) (map[l.item_id] ||= { in: 0, out: 0 })[loan.direction] += l.owed
    }
  }
  return map
}

export const loansOfTab = (views, tab) =>
  tab === 'all' ? views : views.filter((v) => (tab === 'owed' ? v.status === 'open' || v.status === 'overdue' : v.status === tab))

const OWED_SELECT = 'id, direction, received_date, cancelled_at, stock_loan_items(id, item_id, quantity), stock_loan_returns(loan_item_id, kind, quantity, cancelled_at)'
const FULL_SELECT = '*, projects(project_code, project_name), creator:profiles!created_by(full_name), canceller:profiles!cancelled_by(full_name), '
  + 'stock_loan_items(id, item_id, quantity, unit_cost, inventory_items(item_code, item_name, unit)), '
  + 'stock_loan_returns(id, loan_item_id, kind, quantity, return_date, notes, created_at, cancelled_at, cancel_reason, creator:profiles!created_by(full_name)), '
  + 'stock_loan_lots(loan_item_id, qty, is_shortage)'

export const fetchLoans = () => fetchAll(() => supabase.from('stock_loans').select(FULL_SELECT)
  .eq('stock_loan_lots.is_shortage', true).order('created_at', { ascending: false }))
export const fetchOwedLoans = () => fetchAll(() => supabase.from('stock_loans').select(OWED_SELECT).is('cancelled_at', null))

/** Two people add the same new item at once: the name index refuses the second one in English. */
export const loanErrorText = (err) =>
  err?.message?.includes('inventory_items_name_unique') ? 'มีวัสดุชื่อนี้ในทะเบียนแล้ว กรุณาเลือกจากรายการ' : rpcErrorText(err)

export const saveLoan = (id, data, items) => supabase.rpc('save_stock_loan', { p_id: id, p_data: data, p_items: items })
export const receiveLoan = (id, date) => supabase.rpc('receive_stock_loan', { p_id: id, p_date: date })
export const saveLoanReturn = (loanId, { kind, date, notes, items }) =>
  supabase.rpc('save_stock_loan_return', { p_loan_id: loanId, p_kind: kind, p_date: date, p_notes: notes || null, p_items: items })
export const updateLoanReturn = (id, { quantity, date, notes }) =>
  supabase.rpc('update_stock_loan_return', { p_return_id: id, p_quantity: quantity, p_date: date, p_notes: notes || null })
export const cancelLoanReturn = (id, reason) => supabase.rpc('cancel_stock_loan_return', { p_return_id: id, p_reason: reason })
export const cancelLoan = (id, reason) => supabase.rpc('cancel_stock_loan', { p_id: id, p_reason: reason })
