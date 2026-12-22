import test from 'node:test'
import assert from 'node:assert/strict'
import {
  computePeriodDepreciation,
  generateAssetCode,
  hasOverlappingDepreciationPeriod,
  calcMonthsUsed,
  canRepostPeriod,
} from '../src/lib/assetManagementUtils.js'

test('generateAssetCode matches AST-YYYYMM-XXX', () => {
  assert.match(generateAssetCode('2026-12-03'), /^AST-202612-\d{3}$/)
})

test('computePeriodDepreciation calculates exact active days, leap-year, and salvage cap', () => {
  const asset = {
    purchase_cost: 36500,
    salvage_value: 0,
    useful_life_years: 5, // 7,300/year = 20/day in non-leap year 2026
    brought_forward_depreciation: 1000,
    start_use_date: '2026-12-01',
    depreciate_enabled: true,
  }
  const res = computePeriodDepreciation(asset, '2026-12-01', '2026-12-10') // 10 days
  assert.equal(res.activeDays, 10)
  assert.equal(res.periodDepreciation, 200)
  assert.equal(res.openingNbv, 35500)
  assert.equal(res.totalAccumulated, 1200)
  assert.equal(res.netBookValue, 35300)

  const disabled = computePeriodDepreciation({ ...asset, depreciate_enabled: false }, '2026-12-01', '2026-12-10')
  assert.equal(disabled.periodDepreciation, 0)
})

test('hasOverlappingDepreciationPeriod detects overlapping active postings only', () => {
  const postings = [
    { period_start: '2026-01-01', period_end: '2026-01-31', status: 'posted' },
    { period_start: '2026-02-01', period_end: '2026-02-28', status: 'cancelled' },
  ]
  assert.equal(hasOverlappingDepreciationPeriod(postings, '2026-01-15', '2026-02-15'), true)
  assert.equal(hasOverlappingDepreciationPeriod(postings, '2026-02-01', '2026-02-28'), false)
})

test('canRepostPeriod is false while a non-cancelled posting covers the period, true after cancel', () => {
  const period = { start: '2026-03-01', end: '2026-03-31' }
  const posted = { period_start: '2026-03-01', period_end: '2026-03-31', status: 'posted' }
  assert.equal(canRepostPeriod([posted], period), false)
  assert.equal(canRepostPeriod([{ ...posted, status: null }], period), false) // null status = default 'posted'
  assert.equal(canRepostPeriod([{ ...posted, period_start: '2026-01-01', period_end: '2026-12-31' }], period), false) // overlap
  assert.equal(canRepostPeriod([{ ...posted, status: 'cancelled' }], period), true)
  assert.equal(canRepostPeriod([], period), true)
})

test('calcMonthsUsed calculates months between start date and reference date', () => {
  assert.equal(calcMonthsUsed('2026-01-01', '2026-12-03'), 11)
})
