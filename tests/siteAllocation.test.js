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
    const rows = allocateOfficeCost({ '5270-01': 1000 }, logs)
    assert.deepEqual(rows.map((r) => [r.key, r.amount]), [['p1', 625], [OFFICE, 250], ['p2', 125]])
    const odd = allocateOfficeCost({ '5270-01': 100 }, [{ staff_id: 'a', project_id: 'x', days: 1 }, { staff_id: 'a', project_id: 'y', days: 1 }, { staff_id: 'a', project_id: 'z', days: 1 }])
    assert.equal(odd.reduce((s, r) => s + r.amount, 0).toFixed(2), '100.00')
  })
  const line = (account_code, debit, credit = 0) => ({ debit, credit, chart_of_accounts: { account_code } })
  const exp = (lines, over = {}) => ({ project_id: null, status: 'จ่ายเงินแล้ว', journal_entries: { accounting_status: 'อนุมัติแล้ว', journal_entry_lines: lines }, ...over })
  it('office cost: only 5xxx lines of approved journals; no project, not cancelled, not asset', () => {
    assert.deepEqual(officeCost([
      exp([line('5270-01', 100), line('1150-01', 7), line('2110-01', 0, 107)]),
      exp([line('5110-01', 40), line('5270-01', 10), line('2110-01', 0, 50)]),
      exp([line('1520-01', 5000), line('2110-01', 0, 5000)]), // booked as an asset, without the asset flag
      exp([line('5270-01', 50)], { project_id: 'p' }),
      exp([line('5270-01', 70)], { status: 'ยกเลิก' }),
      exp([line('5270-01', 999)], { is_asset: true }),
      exp([line('5270-01', 30)], { journal_entries: { accounting_status: 'รอดำเนินการ', journal_entry_lines: [line('5270-01', 30)] } }),
      exp([], { journal_entries: null }),
    ]), { total: 150, byAccount: { '5270-01': 110, '5110-01': 40 }, count: 2, unposted: 2 })
  })
  it('the parts of each account sum to exactly what was booked in it', () => {
    const byAccount = { '5270-01': 100, '5110-01': 0.01, '5120-01': 33.34 }
    const rows = allocateOfficeCost(byAccount, ['x', 'y', 'z'].map((project_id) => ({ staff_id: 'a', project_id, days: 1 })))
    for (const [code, cost] of Object.entries(byAccount)) assert.equal(rows.reduce((s, r) => s + r.accounts[code], 0).toFixed(2), cost.toFixed(2))
    assert.equal(rows.reduce((s, r) => s + r.amount, 0).toFixed(2), '133.35')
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
