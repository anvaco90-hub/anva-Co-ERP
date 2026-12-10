import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { calcRetention, retentionBalances, retentionReminder } from '../src/lib/retention.js'

describe('retention', () => {
  it('total = work + VAT - WHT; retention from rate or typed', () => {
    const c = calcRetention({ contract_amount: 100000, vat_enabled: true, wht_enabled: true, retention_rate: 5, retention_amount: '' })
    assert.deepEqual(c, { subtotal: 100000, vat: 7000, wht: 3000, total: 104000, retention: 5000, workPayable: 99000 })
    assert.equal(calcRetention({ contract_amount: 1000, retention_rate: 5, retention_amount: 80 }).retention, 80)
    assert.equal(calcRetention({ contract_amount: 1000, vat_enabled: false, wht_enabled: false, retention_rate: 0 }).total, 1000)
  })
  it('balances split work and retention payments', () => {
    const c = calcRetention({ contract_amount: 100000, vat_enabled: true, wht_enabled: true, retention_rate: 5, retention_amount: '' })
    const b = retentionBalances(c, [{ kind: 'work', amount: 50000 }, { amount: 49000 }, { kind: 'retention', amount: 2000 }])
    assert.deepEqual(b, { paidWork: 99000, paidRetention: 2000, paid: 101000, workLeft: 0, retentionLeft: 3000, left: 3000 })
  })
  it('reminds within a month of the due date until released', () => {
    assert.equal(retentionReminder('2026-03-01', '2026-01-15', 100), null)
    assert.deepEqual(retentionReminder('2026-03-01', '2026-02-01', 100), { level: 'due_soon', days: 28 })
    assert.equal(retentionReminder('2026-03-01', '2026-03-05', 100).level, 'overdue')
    assert.equal(retentionReminder('2026-03-01', '2026-02-20', 0), null)
  })
})
