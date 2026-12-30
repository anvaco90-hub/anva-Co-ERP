import test from 'node:test'
import assert from 'node:assert/strict'
import { groupBonusRuns, filterBonusRuns } from '../src/lib/hrUtils.js'

const row = (id, over = {}) => ({
  id, pay_type: 'bonus', run_code: 'BONUS-202612', pay_date: '2026-12-25', status: 'paid', emp_name: `คน ${id}`,
  pay_period_start: '2026-12-01', pay_period_end: '2026-12-31', bonus: 1000.1, wht_amount: 50, net_pay: 950.1, ...over,
})

test('one row per run, with the totals of its people; other pay types are left out', () => {
  const runs = groupBonusRuns([row(1), row(2), row(3, { pay_type: 'salary' })])
  assert.equal(runs.length, 1)
  assert.equal(runs[0].people.length, 2)
  assert.deepEqual([runs[0].bonus, runs[0].wht, runs[0].net], [2000.2, 100, 1900.2])
})

test('a cancelled run and the run paid again under the same code stay apart', () => {
  const runs = groupBonusRuns([row(1, { status: 'cancelled' }), row(2)])
  assert.deepEqual(runs.map((r) => r.cancelled), [true, false])
})

test('the same code paid on two dates is two runs, because a run is cancelled by code and date', () => {
  assert.equal(groupBonusRuns([row(1), row(2, { pay_date: '2026-12-28' })]).length, 2)
})

test('filter by year, status and name or code', () => {
  const runs = groupBonusRuns([row(1), row(2, { run_code: 'BONUS-202512', pay_date: '2025-12-25', emp_name: 'สมชาย' }), row(3, { status: 'cancelled' })])
  const find = (f) => filterBonusRuns(runs, f).map((r) => r.people[0].id)
  assert.deepEqual(find({}), [1, 2, 3])
  assert.deepEqual(find({ year: '2025' }), [2])
  assert.deepEqual(find({ status: 'cancelled' }), [3])
  assert.deepEqual(find({ status: 'paid' }), [1, 2])
  assert.deepEqual(find({ query: ' สมชาย ' }), [2])
  assert.deepEqual(find({ query: 'bonus-202612' }), [1, 3])
})
