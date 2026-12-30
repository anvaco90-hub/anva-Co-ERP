import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { workDays, lineAmount, laborHistory, laborTotals, laborWht, nextDay, validateLaborLines } from '../src/lib/dailyLabor.js'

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

  const hour = { worker_name: 'ก', start_date: '2026-12-01', end_date: '2026-12-01', pay_unit: 'hour', hours: 6.5, daily_rate: 80 }
  it('hourly line = hours x rate, whatever the days say; tax is worked out on day and hour lines together', () => {
    assert.equal(lineAmount({ ...hour, days: 3 }), 520)
    const day = { worker_name: 'ก', start_date: '2026-12-02', end_date: '2026-12-03', daily_rate: 500 }
    assert.equal(laborTotals([hour, day]).total, 1520)
    assert.deepEqual(laborWht([hour, day], 3), { wht: 45.6, net: 1474.4, leadNet: 0 })
  })
  it('hourly line needs hours, at most 24 a day', () => {
    const ok = (hours) => validateLaborLines([{ ...hour, hours }]).ok
    assert.deepEqual([ok(6.5), ok(24), ok(''), ok(0), ok(24.5)], [true, true, false, false, false])
  })
  it('history lists paid lines by pay date, for a day or a month', () => {
    const sheet = (id, status, paid_date, lines) => ({ id, title: id, status, paid_date, daily_labor_lines: lines })
    const sheets = [
      sheet('a', 'จ่ายแล้ว', '2026-12-05', [{ ...hour, id: 1, amount: 520, project_id: 'p1', position: 'ช่างไฟ' }, { ...hour, id: 2, worker_name: 'ข', pay_unit: undefined, amount: 500 }]),
      sheet('b', 'จ่ายแล้ว', null, [{ ...hour, id: 3, end_date: '2026-11-30', amount: 100 }]),
      sheet('c', 'ร่าง', null, [{ ...hour, id: 4, amount: 999 }]),
      sheet('d', 'ยกเลิก', '2026-12-05', [{ ...hour, id: 5, amount: 999 }]),
    ]
    const ids = (opts) => laborHistory(sheets, opts).rows.map((r) => r.id)
    assert.deepEqual(ids(), [1, 2, 3])
    assert.deepEqual(ids({ dateFilter: { mode: 'day', date: '2026-12-05' } }), [1, 2])
    assert.deepEqual(ids({ dateFilter: { mode: 'month', month: 11, year: 2026 } }), [3])
    assert.deepEqual([ids({ unit: 'hour' }), ids({ unit: 'day' }), ids({ projectId: 'p1' }), ids({ query: 'ช่างไฟ' })], [[1, 3], [2], [1], [1]])
    const all = laborHistory(sheets)
    assert.deepEqual([all.total, all.people], [1120, 2])
  })
})
