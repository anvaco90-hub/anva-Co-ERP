import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { nextDueInstallment, reminderChannel, reminderFor, validatePaymentSchedule } from '../src/lib/paymentReminders.js'

describe('reminderFor', () => {
  it('cheque warns from 14 days, then 7', () => {
    assert.equal(reminderFor('2026-01-20', '2026-01-05', 'cheque'), null) // 15 days
    assert.deepEqual(reminderFor('2026-01-20', '2026-01-06', 'cheque'), { level: 'due_soon', days: 14, threshold: 14 })
    assert.equal(reminderFor('2026-01-20', '2026-01-13', 'cheque').threshold, 7)
  })
  it('transfer warns from 7 then 3; contractor only from 3', () => {
    assert.equal(reminderFor('2026-01-20', '2026-01-12', 'transfer'), null)
    assert.equal(reminderFor('2026-01-20', '2026-01-17', 'transfer').threshold, 3)
    assert.equal(reminderFor('2026-01-20', '2026-01-16', 'contractor'), null)
    assert.equal(reminderFor('2026-01-20', '2026-01-20', 'contractor').level, 'today')
  })
  it('past due is overdue', () => {
    assert.equal(reminderFor('2026-01-20', '2026-01-22', 'cheque').level, 'overdue')
  })
})

describe('nextDueInstallment', () => {
  const sched = [
    { seq: 1, due_date: '2026-01-10', amount: 300 },
    { seq: 2, due_date: '2026-02-10', amount: 700 },
  ]
  it('payments fill installments in order', () => {
    assert.deepEqual(nextDueInstallment({}, sched, 0), { seq: 1, dueDate: '2026-01-10', amount: 300, count: 2 })
    assert.deepEqual(nextDueInstallment({}, sched, 100), { seq: 1, dueDate: '2026-01-10', amount: 200, count: 2 })
    assert.deepEqual(nextDueInstallment({}, sched, 300), { seq: 2, dueDate: '2026-02-10', amount: 700, count: 2 })
    assert.equal(nextDueInstallment({}, sched, 1000), null)
  })
  it('no schedule: remaining balance on the doc due date', () => {
    assert.deepEqual(nextDueInstallment({ total_amount: 500, due_date: '2026-03-01' }, [], 200), { seq: null, dueDate: '2026-03-01', amount: 300, count: 0 })
  })
})

describe('reminderChannel / validatePaymentSchedule', () => {
  it('stored channel wins, cheque method falls back to cheque', () => {
    assert.equal(reminderChannel({ pay_reminder: 'contractor', payment_method: 'เช็ค' }), 'contractor')
    assert.equal(reminderChannel({ payment_method: 'เช็ค' }), 'cheque')
    assert.equal(reminderChannel({}), 'transfer')
  })
  it('schedule must sum to the total', () => {
    assert.equal(validatePaymentSchedule([{ due_date: 'x', amount: 300 }, { due_date: 'y', amount: 700 }], 1000).ok, true)
    assert.equal(validatePaymentSchedule([{ due_date: 'x', amount: 300 }], 1000).ok, false)
    assert.equal(validatePaymentSchedule([{ due_date: '', amount: 1000 }], 1000).ok, false)
  })
})
