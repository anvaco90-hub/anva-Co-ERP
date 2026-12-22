import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { workDays, lineAmount, laborTotals, nextDay, validateLaborLines } from '../src/lib/dailyLabor.js'

describe('dailyLabor', () => {
  it('nextDay crosses month and year ends, empty stays empty', () => {
    assert.equal(nextDay('2026-01-31'), '2026-02-01')
    assert.equal(nextDay('2026-12-31'), '2027-01-01')
    assert.equal(nextDay(''), '')
  })

  it('counts days inclusively', () => {
    assert.equal(workDays('2026-01-01', '2026-01-10'), 10)
    assert.equal(workDays('2026-01-10', '2026-01-01'), 0)
    assert.equal(workDays('', '2026-01-01'), 0)
  })
  it('amount = days x rate; typed days override the range', () => {
    assert.equal(lineAmount({ start_date: '2026-01-01', end_date: '2026-01-05', daily_rate: 400, days: '' }), 2000)
    assert.equal(lineAmount({ start_date: '2026-01-01', end_date: '2026-01-05', daily_rate: 400, days: 3 }), 1200)
  })
  it('sums lines paid through the lead worker', () => {
    const l = (name, lead) => ({ worker_name: name, start_date: '2026-01-01', end_date: '2026-01-02', daily_rate: 500, pay_via_lead: lead })
    assert.deepEqual(laborTotals([l('ก', true), l('ข', true), l('ข', true), l('ค', false)]), { total: 4000, viaLead: 3000, direct: 1000, viaLeadCount: 2 })
  })
  it('rejects missing name, bad dates, days beyond range', () => {
    assert.equal(validateLaborLines([{ worker_name: 'ก', start_date: '2026-01-01', end_date: '2026-01-02', daily_rate: 1 }]).ok, true)
    assert.equal(validateLaborLines([{ worker_name: '', start_date: '2026-01-01', end_date: '2026-01-02', daily_rate: 1 }]).ok, false)
    assert.equal(validateLaborLines([{ worker_name: 'ก', start_date: '2026-01-01', end_date: '2026-01-02', daily_rate: 1, days: 5 }]).ok, false)
  })
})
