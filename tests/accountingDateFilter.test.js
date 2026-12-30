import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  createDefaultAccountingDateFilter,
  normalizeDateYmd,
  matchesAccountingDateFilter,
  formatAccountingDateFilterLabel,
  getAvailableAccountingYears,
  lastDaysFilter,
} from '../src/lib/accountingDateFilter.js'

describe('Accounting Day/Month/Year Filter Helpers (src/lib/accountingDateFilter.js)', () => {
  it('last 7 / 30 days is a range that ends today', () => {
    const now = new Date('2027-01-03T09:30:00')
    const week = lastDaysFilter(7, now)
    assert.deepEqual([week.mode, week.preset, week.fromDate, week.toDate], ['range', 'last7', '2026-12-27', '2027-01-03'])
    assert.equal(lastDaysFilter(30, now).fromDate, '2026-12-04')
    assert.equal(matchesAccountingDateFilter('2026-12-27', week), true)
    assert.equal(matchesAccountingDateFilter('2026-12-26', week), false)
  })

  it('creates default filter in "all" mode with current date metadata', () => {
    const filter = createDefaultAccountingDateFilter(new Date('2026-12-01T09:30:00'))
    assert.equal(filter.mode, 'all')
    assert.equal(filter.date, '2026-12-01')
    assert.equal(filter.month, 12)
    assert.equal(filter.year, 2026)
    assert.equal(filter.fromDate, '2026-12-01')
    assert.equal(filter.toDate, '2026-12-01')
  })

  it('normalizes YYYY-MM-DD and ISO timestamps cleanly', () => {
    assert.equal(normalizeDateYmd('2026-12-01'), '2026-12-01')
    assert.equal(normalizeDateYmd('2026-12-01T14:25:00.000Z'), '2026-12-01')
    assert.equal(normalizeDateYmd(''), '')
    assert.equal(normalizeDateYmd(null), '')
  })

  it('matches all, day, month, year, and date range modes accurately', () => {
    assert.equal(matchesAccountingDateFilter('2026-12-01', { mode: 'all' }), true)
    assert.equal(matchesAccountingDateFilter(null, { mode: 'all' }), true)

    assert.equal(
      matchesAccountingDateFilter('2026-12-01T10:00:00Z', { mode: 'day', date: '2026-12-01' }),
      true
    )
    assert.equal(
      matchesAccountingDateFilter('2026-12-02', { mode: 'day', date: '2026-12-01' }),
      false
    )

    assert.equal(
      matchesAccountingDateFilter('2026-12-15', { mode: 'month', month: 12, year: 2026 }),
      true
    )
    assert.equal(
      matchesAccountingDateFilter('2026-11-15', { mode: 'month', month: 12, year: 2026 }),
      false
    )

    assert.equal(
      matchesAccountingDateFilter('2026-01-05', { mode: 'year', year: 2026 }),
      true
    )
    assert.equal(
      matchesAccountingDateFilter('2025-12-31', { mode: 'year', year: 2026 }),
      false
    )

    assert.equal(
      matchesAccountingDateFilter('2026-12-10', {
        mode: 'range',
        fromDate: '2026-12-01',
        toDate: '2026-12-15',
      }),
      true
    )
    assert.equal(
      matchesAccountingDateFilter('2026-12-20', {
        mode: 'range',
        fromDate: '2026-12-01',
        toDate: '2026-12-15',
      }),
      false
    )
    assert.equal(
      matchesAccountingDateFilter('', { mode: 'month', month: 12, year: 2026 }),
      false
    )
  })

  it('formats Thai Buddhist Era labels and generates year options', () => {
    assert.equal(
      formatAccountingDateFilterLabel({ mode: 'month', month: 12, year: 2026 }),
      'เดือน ธันวาคม 2569'
    )
    assert.equal(
      formatAccountingDateFilterLabel({ mode: 'year', year: 2026 }),
      'ปี พ.ศ. 2569 (2026)'
    )
    assert.equal(
      formatAccountingDateFilterLabel({ mode: 'day', date: '2026-12-01' }),
      'วันที่ 1 ธันวาคม 2569'
    )

    const years = getAvailableAccountingYears(2026)
    assert.deepEqual(years, [2027, 2026, 2025, 2024, 2023, 2022, 2021])
  })
})
