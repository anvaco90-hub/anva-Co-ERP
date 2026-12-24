import test from 'node:test'
import assert from 'node:assert/strict'
import {
  computePeriodDepreciation,
  generateAssetCode,
  hasOverlappingDepreciationPeriod,
  calcMonthsUsed,
  canRepostPeriod,
  buildDepreciationJournalLines,
  computeAssetDisposal,
  assetPostings,
  computeReportFigures,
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

test('yearly depreciation stops at the salvage value and carries the earlier years', () => {
  const asset = { purchase_cost: 100001, salvage_value: 1, useful_life_years: 5, start_use_date: '2021-01-01' }
  const years = [2021, 2022, 2023, 2024, 2025, 2026, 2027, 2028].map((y) => computePeriodDepreciation(asset, `${y}-01-01`, `${y}-12-31`))
  assert.deepEqual(years.map((r) => r.periodDepreciation), [20000, 20000, 20000, 20000, 20000, 0, 0, 0])
  assert.equal(years[2].broughtForward, 40000)
  assert.equal(years[2].netBookValue, 40001)
  assert.equal(years[7].netBookValue, 1)
})

test('monthly periods add up to the yearly amount, and a period before first use is zero', () => {
  const asset = { purchase_cost: 10000, salvage_value: 1, useful_life_years: 3, start_use_date: '2024-02-10' }
  const month = (m) => computePeriodDepreciation(asset, `2024-${String(m).padStart(2, '0')}-01`, new Date(Date.UTC(2024, m, 0)).toISOString().slice(0, 10)).periodDepreciation
  const sum = Array.from({ length: 12 }, (_, i) => month(i + 1)).reduce((a, b) => a + b, 0)
  assert.equal(month(1), 0)
  assert.equal(Math.round(sum * 100) / 100, computePeriodDepreciation(asset, '2024-01-01', '2024-12-31').periodDepreciation)
})

test('an opening asset counts from the day after its opening date, not from first use again', () => {
  const asset = { purchase_cost: 100001, salvage_value: 1, useful_life_years: 5, start_use_date: '2023-01-01', brought_forward_depreciation: 60000, brought_forward_date: '2025-12-31' }
  const now = computePeriodDepreciation(asset, '2023-01-01', '2026-12-31')
  assert.equal(now.periodDepreciation, 20000)
  assert.equal(now.netBookValue, 20001)
  assert.equal(computePeriodDepreciation(asset, '2025-01-01', '2025-12-31').periodDepreciation, 0)
  assert.equal(computePeriodDepreciation(asset, '2028-01-01', '2028-12-31').periodDepreciation, 0)
})

test('computeAssetDisposal books only the depreciation that is not posted yet', () => {
  const asset = { purchase_cost: 100001, salvage_value: 1, useful_life_years: 5, start_use_date: '2024-01-01', created_at: '2024-01-05T00:00:00Z' }
  const postings = [
    { period_start: '2024-01-01', period_end: '2024-12-31', status: 'posted', created_at: '2025-01-02T00:00:00Z' },
    { period_start: '2025-01-01', period_end: '2025-12-31', status: 'cancelled', created_at: '2026-01-02T00:00:00Z' },
  ]
  assert.deepEqual(computeAssetDisposal(asset, postings, '2025-12-31', 70000), {
    cost: 100001, postedAccumulated: 20000, catchUp: 20000, netBookValue: 60001, result: 9999, postingCount: 1,
  })
  assert.equal(computeAssetDisposal(asset, postings, '2025-12-31').result, -60001)
  // registered after the posting: that posting did not include it
  assert.equal(computeAssetDisposal({ ...asset, created_at: '2025-06-01T00:00:00Z' }, postings, '2025-12-31').postedAccumulated, 0)
  // opening amount is already in the ledger
  const opening = { ...asset, brought_forward_depreciation: 40000, brought_forward_date: '2025-12-31', created_at: '2026-01-05T00:00:00Z' }
  const o = computeAssetDisposal(opening, postings, '2026-12-31')
  assert.deepEqual([o.postedAccumulated, o.catchUp, o.netBookValue], [40000, 20000, 40001])
})

test('assetPostings: only active postings made after registration for a period the asset was in use', () => {
  const asset = { start_use_date: '2025-06-01', created_at: '2025-06-01T00:00:00Z' }
  const p = (period_end, created_at, status = 'posted') => ({ period_end, created_at, status })
  assert.equal(assetPostings(asset, [p('2025-12-31', '2026-01-02T00:00:00Z')]).length, 1)
  assert.equal(assetPostings(asset, [
    p('2025-12-31', '2026-01-02T00:00:00Z', 'cancelled'),
    p('2025-12-31', '2025-05-01T00:00:00Z'),
    p('2025-05-31', '2025-07-01T00:00:00Z'),
  ]).length, 0)
})

test('report of a disposed asset stops at the disposal date and keeps its history', () => {
  const asset = { purchase_cost: 100001, salvage_value: 1, useful_life_years: 5, start_use_date: '2024-01-01', status: 'disposed', disposal_date: '2025-12-31' }
  const pick = (y) => { const c = computeReportFigures(asset, `${y}-01-01`, `${y}-12-31`); return [c.broughtForward, c.openingNbv, c.periodDepreciation, c.netBookValue] }
  assert.deepEqual(pick(2024), [0, 100001, 20000, 80001])
  assert.deepEqual(pick(2025), [20000, 80001, 20000, 0])
  assert.deepEqual(pick(2026), [0, 0, 0, 0])
})

test('buildDepreciationJournalLines posts to the accounts of each asset and balances', () => {
  const row = (dr, cr, amount) => ({ asset: { depreciation_account_code: dr, accum_depr_account_code: cr }, calc: { periodDepreciation: amount } })
  const lines = buildDepreciationJournalLines([row('5240-01', '1590-01', 10.1), row('5241-01', '1590-01', 20.2), row(null, null, 5), row('5299-01', '1599-01', 0)])
  assert.deepEqual(lines, [
    { code: '5240-01', debit: 15.1, credit: 0 },
    { code: '5241-01', debit: 20.2, credit: 0 },
    { code: '1590-01', debit: 0, credit: 35.3 },
  ])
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
