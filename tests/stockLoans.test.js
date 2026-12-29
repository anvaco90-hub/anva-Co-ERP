import { test } from 'node:test'
import assert from 'node:assert/strict'
import { loanErrorText, loanView, owedByItem, loansOfTab } from '../src/lib/stockLoans.js'
import { dedupeReceiptLots } from '../src/lib/receiptLotDedupe.js'

const item = (id, item_id, quantity) => ({ id, item_id, quantity, inventory_items: { item_name: item_id, unit: 'ชิ้น' } })
const back = (loan_item_id, quantity, extra = {}) => ({ id: `${loan_item_id}-${quantity}`, loan_item_id, quantity, kind: 'return', cancelled_at: null, ...extra })
const loan = (extra = {}) => ({ id: 'L', direction: 'in', received_date: '2026-12-20', due_date: '2027-01-15', cancelled_at: null, stock_loan_items: [item('a', 'A', 10)], stock_loan_returns: [], stock_loan_lots: [], ...extra })

test('owed = borrowed - returned - lost; a cancelled return does not count; a removed line is hidden', () => {
  const v = loanView(loan({
    stock_loan_items: [item('a', 'A', 10), item('b', 'B', 0)],
    stock_loan_returns: [back('a', 4), back('a', 1, { kind: 'lost' }), back('a', 2, { cancelled_at: '2026-12-29' })],
  }), '2026-12-29')
  assert.deepEqual([v.qty, v.returned, v.lost, v.owed, v.status, v.lines.length], [10, 4, 1, 5, 'open', 1])
})

test('overdue only after the due date, and never when nothing is owed', () => {
  assert.equal(loanView(loan(), '2027-01-15').status, 'open')
  assert.equal(loanView(loan(), '2027-01-16').status, 'overdue')
  assert.equal(loanView(loan(), '2027-01-18').overdueDays, 3)
  assert.equal(loanView(loan({ due_date: null }), '2030-01-01').status, 'open')
  assert.equal(loanView(loan({ stock_loan_returns: [back('a', 10)] }), '2030-01-01').status, 'closed')
  assert.equal(loanView(loan({ cancelled_at: '2026-12-29' }), '2030-01-01').status, 'cancelled')
})

test('missing quantity per item is what is still missing after later corrections', () => {
  const v = loanView(loan({ stock_loan_lots: [{ loan_item_id: 'a', qty: -3, is_shortage: true }, { loan_item_id: 'a', qty: 1, is_shortage: true }] }), '2026-12-29')
  assert.equal(v.shortage, 2)
  assert.equal(v.lines[0].shortage, 2)
})

test('a removed line still warns about its missing quantity', () => {
  const v = loanView(loan({ stock_loan_items: [item('a', 'A', 0), item('b', 'B', 5)], stock_loan_lots: [{ loan_item_id: 'a', qty: -10, is_shortage: true }] }), '2026-12-29')
  assert.deepEqual([v.lines.length, v.shortage, v.shortLines.map((l) => l.item_id)], [1, 10, ['A']])
})

test('stock page: each direction apart, cancelled and settled loans left out', () => {
  assert.deepEqual(owedByItem([
    loan({ party_name: 'หาดใหญ่', stock_loan_returns: [back('a', 4)] }),
    loan({ direction: 'out', party_name: 'ร้าน ก', stock_loan_items: [item('c', 'A', 2)] }),
    loan({ cancelled_at: 'x' }),
    loan({ stock_loan_returns: [back('a', 10)] }),
  ]), { A: { in: 6, out: 2 } })
})

test('borrowed goods that have not arrived are waiting: never owed or overdue; lent goods never wait', () => {
  const waiting = loan({ received_date: null })
  const v = loanView(waiting, '2030-01-01')
  assert.deepEqual([v.status, v.qty, v.owed], ['waiting', 10, 0])
  assert.deepEqual(owedByItem([waiting]), {})
  assert.equal(loansOfTab([v], 'owed').length, 0)
  assert.equal(loansOfTab([v], 'waiting').length, 1)
  assert.equal(loanView(loan({ received_date: null, cancelled_at: 'x' }), '2030-01-01').status, 'cancelled')
  assert.equal(loanView(loan({ direction: 'out', received_date: null }), '2026-12-29').status, 'open')
})

test('the outstanding tab includes overdue loans', () => {
  const views = ['open', 'overdue', 'closed', 'cancelled'].map((status) => ({ status }))
  assert.equal(loansOfTab(views, 'owed').length, 2)
  assert.equal(loansOfTab(views, 'overdue').length, 1)
  assert.equal(loansOfTab(views, 'all').length, 4)
})

test('borrowed goods are not in the receipts list', () => {
  assert.deepEqual(dedupeReceiptLots([{ id: 1, lot_type: 'borrow', item_id: 'A', qty_received: 5 }, { id: 2, lot_type: 'receipt', item_id: 'A', qty_received: 5 }]).map((r) => r.id), [2])
})

test('a new item name taken by someone else at the same moment is told in Thai; other errors stay as they are', () => {
  assert.equal(loanErrorText({ code: '23505', message: 'duplicate key value violates unique constraint "inventory_items_name_unique"' }), 'มีวัสดุชื่อนี้ในทะเบียนแล้ว กรุณาเลือกจากรายการ')
  assert.equal(loanErrorText({ message: 'กรุณาระบุว่ายืมกับใคร' }), 'กรุณาระบุว่ายืมกับใคร')
})
