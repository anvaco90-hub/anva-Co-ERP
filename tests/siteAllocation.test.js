import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { personShares, siteShares, allocateOfficeCost, officeCost, allocateSalaries, OFFICE } from '../src/lib/siteAllocation.js'

const logs = [
  { staff_id: 'a', project_id: 'p1', days: 15 },
  { staff_id: 'a', project_id: 'p2', days: 5 },
  { staff_id: 'b', project_id: 'p1', days: 10 },
  { staff_id: 'b', project_id: null, days: 10 },
]

describe('siteAllocation', () => {
  it('per person % of site days', () => {
    const s = personShares(logs)
    assert.deepEqual(s.a.sites, { p1: { days: 15, pct: 75 }, p2: { days: 5, pct: 25 } })
    assert.equal(s.b.sites[OFFICE].pct, 50)
  })
  it('all staff shares', () => {
    assert.deepEqual(siteShares(logs), { total: 40, sites: { p1: { days: 25, pct: 62.5 }, p2: { days: 5, pct: 12.5 }, [OFFICE]: { days: 10, pct: 25 } } })
  })
  it('allocates cost by staff-days and sums exactly', () => {
    const rows = allocateOfficeCost(1000, logs)
    assert.deepEqual(rows.map((r) => [r.key, r.amount]), [['p1', 625], [OFFICE, 250], ['p2', 125]])
    const odd = allocateOfficeCost(100, [{ staff_id: 'a', project_id: 'x', days: 1 }, { staff_id: 'a', project_id: 'y', days: 1 }, { staff_id: 'a', project_id: 'z', days: 1 }])
    assert.equal(odd.reduce((s, r) => s + r.amount, 0).toFixed(2), '100.00')
  })
  it('office cost: no project, not cancelled, not asset, pre-VAT', () => {
    assert.equal(officeCost([
      { project_id: null, status: 'จ่ายเงินแล้ว', subtotal: 100, total_amount: 107 },
      { project_id: 'p', status: 'จ่ายเงินแล้ว', subtotal: 50 },
      { project_id: null, status: 'ยกเลิก', subtotal: 70 },
      { project_id: null, status: 'จ่ายเงินแล้ว', subtotal: 999, is_asset: true },
    ]), 100)
  })
})

it('allocateSalaries splits each salary by own site days; no logs = office', () => {
  const logs = [
    { staff_id: 's1', project_id: 'p1', days: 10 },
    { staff_id: 's1', project_id: null, days: 20 },
    { staff_id: 's2', project_id: 'p1', days: 3 },
  ]
  const rows = allocateSalaries({ s1: 30000, s2: 9000, s3: 5000 }, logs)
  const by = Object.fromEntries(rows.map((r) => [r.key, r.amount]))
  assert.deepEqual(by, { p1: 19000, office: 25000 })
})
