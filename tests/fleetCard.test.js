import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { inMonthRange, sumBy, plateByMonth } from '../src/lib/fleetCard.js'

const rows = [
  { transaction_date: '2026-01-05', vehicle_plate: 'กข 1', division: 'โยธา', amount: 1000 },
  { transaction_date: '2026-01-20', vehicle_plate: 'กข 1', division: 'โซล่าเซลล์', amount: 500 },
  { transaction_date: '2026-02-03', vehicle_plate: 'คง 2', division: 'โยธา', amount: 700 },
  { transaction_date: '2026-03-01', vehicle_plate: '', division: '', amount: 100 },
]

describe('fleetCard', () => {
  it('filters by month range inclusive', () => {
    assert.equal(inMonthRange(rows, '2026-01', '2026-02').length, 3)
    assert.equal(inMonthRange(rows, '2026-02', '2026-02').length, 1)
  })
  it('sums per key with fallback', () => {
    assert.deepEqual(sumBy(rows, 'division'), [
      { key: 'โยธา', amount: 1700, count: 2 },
      { key: 'โซล่าเซลล์', amount: 500, count: 1 },
      { key: 'ไม่ระบุ', amount: 100, count: 1 },
    ])
  })
  it('plate x month grid across a year boundary', () => {
    const g = plateByMonth([...rows, { transaction_date: '2025-12-30', vehicle_plate: 'กข 1', amount: 50 }], '2025-12', '2026-02')
    assert.deepEqual(g.months, ['2025-12', '2026-01', '2026-02'])
    assert.deepEqual(g.rows[0], { key: 'กข 1', byMonth: { '2025-12': 50, '2026-01': 1500 }, total: 1550 })
  })
})
