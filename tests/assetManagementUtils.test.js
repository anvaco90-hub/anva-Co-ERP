import test from 'node:test'
import assert from 'node:assert/strict'
import { computePeriodDepreciation, generateAssetCode } from '../src/lib/assetManagementUtils.js'

test('generateAssetCode matches AST-YYYYMM-XXX', () => {
  assert.match(generateAssetCode('2026-12-03'), /^AST-202612-\d{3}$/)
})

test('computePeriodDepreciation calculates exact active days and NBV', () => {
  const asset = {
    purchase_cost: 36500,
    salvage_value: 0,
    useful_life_years: 5, // 7,300/year = 20/day
    brought_forward_depreciation: 1000,
    start_use_date: '2026-12-01',
  }
  const res = computePeriodDepreciation(asset, '2026-12-01', '2026-12-10') // 10 days
  assert.equal(res.activeDays, 10)
  assert.equal(res.periodDepreciation, 200)
  assert.equal(res.totalAccumulated, 1200)
  assert.equal(res.netBookValue, 35300)
})
