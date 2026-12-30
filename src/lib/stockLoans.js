import { supabase, fetchAll } from './supabase.js'
import { rpcErrorText } from './rpcErrors.js'

/** in = we borrow, out = we lend (stock_loans.direction, migration 244). */
export const LOAN_DIRECTION = { in: 'ยืมเข้า', out: 'ให้ยืม' }
/** Who has to give the goods back, in one phrase. */
export const LOAN_OWER = { in: 'เราต้องคืนเขา', out: 'เขาต้องคืนเรา' }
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

/** Days charged between two YYYY-MM-DD dates. The first day is not counted, but the least is 1. */
export const rentDays = (from, to) => Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / 86400000))

/**
 * Daily rent of a loanView row up to `today`: every return or loss is charged to its own date, what is still owed to today.
 * Starts when the goods change hands. Returns the rent per line id, and `total` with the flat fee on top.
 */
export function loanRent(v, today) {
  const start = v.direction === 'in' ? v.received_date : v.loan_date
  const none = v.status === 'cancelled' || v.status === 'waiting'
  const byLine = Object.fromEntries(v.lines.map((l) => {
    const rate = Number(l.daily_rate) || 0
    if (none || !rate) return [l.id, 0]
    const back = (v.stock_loan_returns || []).filter((r) => !r.cancelled_at && r.loan_item_id === l.id)
    const unitDays = sum(back, (r) => r.quantity * rentDays(start, r.return_date)) + (l.owed > 0 && start <= today ? l.owed * rentDays(start, today) : 0)
    return [l.id, Math.round(unitDays * rate * 100) / 100]
  }))
  const daily = Math.round(sum(Object.values(byLine), (x) => x) * 100) / 100
  return {
    byLine, daily,
    hasRate: v.lines.some((l) => Number(l.daily_rate) > 0),
    perDay: none ? 0 : Math.round(sum(v.lines, (l) => l.owed * (Number(l.daily_rate) || 0)) * 100) / 100, // what one more day costs
    total: v.status === 'cancelled' ? 0 : Math.round((daily + (Number(v.fee) || 0)) * 100) / 100,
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

/** One sentence for the detail window: where this loan stands and which button comes next. `v` = a loanView row. */
export function loanNextStep(v) {
  const late = v.status === 'overdue' ? `เกินกำหนด ${v.overdueDays} วันแล้ว ` : ''
  if (v.status === 'waiting') return 'ของยังมาไม่ถึง เมื่อได้ของแล้วกด "รับของ" สต็อกจึงจะเพิ่ม'
  if (v.status === 'open' || v.status === 'overdue') {
    return v.direction === 'in'
      ? `${late}เรายังต้องคืนเขาอีก ${v.owed} เมื่อส่งคืนแล้วกด "คืนของ" สต็อกจะลด`
      : `${late}เขายังต้องคืนเราอีก ${v.owed} เมื่อได้ของคืนแล้วกด "รับคืน" สต็อกจะเพิ่ม`
  }
  return v.status === 'closed' ? 'จบแล้ว ไม่มีของค้าง' : 'ใบนี้ถูกยกเลิกแล้ว'
}

/** The button that moves this loan forward, or null: `kind` = the form it opens in the detail window. */
export function loanAction(v) {
  if (v.status === 'waiting') return { kind: 'receive', label: 'รับของ' }
  if (v.status === 'open' || v.status === 'overdue') return { kind: 'return', label: v.direction === 'in' ? 'คืนของ' : 'รับคืน' }
  return null
}

/** Status in words, for the badge and for paper. */
export const loanStatusText = (v) => ({
  cancelled: 'ยกเลิก',
  waiting: 'รอรับของ',
  overdue: `เกินกำหนด ${v.overdueDays} วัน`,
  closed: v.lost > 0 ? `ปิดแล้ว (ไม่ได้คืน ${v.lost})` : 'คืนครบ',
  open: v.returned > 0 ? 'คืนบางส่วน' : 'ค้างคืน',
}[v.status])

/** Every borrowing, lending, return and loss as one dated row per item, oldest first. `stock` = what it did to the stock. */
export function loanEvents(views) {
  const rows = []
  for (const v of views) {
    const isIn = v.direction === 'in'
    const loanOff = v.status === 'cancelled'
    const row = (l, x) => rows.push({
      loan_no: v.loan_no, party_name: v.party_name, direction: v.direction, item: l.inventory_items, ...x, stock: x.cancelled ? 0 : x.stock,
    })
    for (const l of v.lines) {
      const waiting = isIn && !v.received_date
      row(l, {
        key: l.id, date: (isIn && v.received_date) || v.loan_date, label: waiting ? 'ยืมเข้า (รอรับของ)' : LOAN_DIRECTION[v.direction],
        qty: l.quantity, stock: waiting ? 0 : isIn ? l.quantity : -l.quantity, by: v.creator?.full_name, notes: v.notes, cancelled: loanOff, at: v.created_at,
      })
      for (const r of v.stock_loan_returns || []) {
        if (r.loan_item_id !== l.id) continue
        const qty = Number(r.quantity)
        const lost = r.kind === 'lost'
        row(l, {
          key: r.id, date: r.return_date, label: lost ? 'ไม่ได้คืน' : isIn ? 'คืนของให้เขา' : 'รับคืน',
          qty, stock: lost ? 0 : isIn ? -qty : qty, by: r.creator?.full_name, notes: r.notes, cancelled: loanOff || Boolean(r.cancelled_at), at: r.created_at,
        })
      }
    }
  }
  return rows.sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.at).localeCompare(String(b.at)))
}

/** The two people who sign the paper of one loan: lender, then borrower. Nobody signs a cancelled loan. */
export function loanSigners(v) {
  if (v.status === 'cancelled') return []
  const [lender, borrower] = v.direction === 'in' ? [v.party_name, 'บริษัท'] : ['บริษัท', v.party_name]
  return [`ผู้ให้ยืม (${lender})`, `ผู้ยืม (${borrower})`]
}

export const loansOfTab = (views, tab) =>
  tab === 'all' ? views : views.filter((v) => (tab === 'owed' ? v.status === 'open' || v.status === 'overdue' : v.status === tab))

const OWED_SELECT = 'id, direction, received_date, cancelled_at, stock_loan_items(id, item_id, quantity), stock_loan_returns(loan_item_id, kind, quantity, cancelled_at)'
const FULL_SELECT = '*, projects(project_code, project_name), creator:profiles!created_by(full_name), canceller:profiles!cancelled_by(full_name), '
  + 'stock_loan_items(id, item_id, quantity, unit_cost, daily_rate, inventory_items(item_code, item_name, unit)), '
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
