import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { personShares, allocateOfficeCost, officeCost, officeShareValues, runsInMonth, allocateSalaries, wrongMonthReason, OFFICE } from '../src/lib/siteAllocation.js'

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
  it('refuses a month in the future or outside the project dates, and allows what has no dates', () => {
    const today = '2026-12-30'
    const p = { project_name: 'P', start_date: '2026-10-15', end_date: '2026-11-01' }
    assert.match(wrongMonthReason('2099-12', today), /ยังมาไม่ถึง/)
    assert.equal(wrongMonthReason('2026-12', today), '')
    assert.match(wrongMonthReason('2026-09', today, [p]), /นอกช่วงเวลาของโครงการ P/)
    assert.match(wrongMonthReason('2026-12', today, [p]), /นอกช่วงเวลาของโครงการ P/)
    assert.deepEqual(['2026-10', '2026-11'].map((m) => wrongMonthReason(m, today, [p])), ['', ''])
    assert.equal(wrongMonthReason('2026-12', today, [{ ...p, contract_extension_end: '2026-12-31' }]), '')
    assert.equal(wrongMonthReason('2026-12', today, [{ project_name: 'Q', start_date: null, end_date: null }]), '')
  })
  it('a project shares a month its own dates touch; an extension moves the end', () => {
    const p = { start_date: '2026-03-31', end_date: '2026-05-01' }
    assert.deepEqual(['2026-02', '2026-03', '2026-04', '2026-05', '2026-06'].map((m) => runsInMonth(p, m)), [false, true, true, true, false])
    assert.equal(runsInMonth({ ...p, contract_extension_end: '2026-06-10' }, '2026-06'), true)
    assert.equal(runsInMonth({ start_date: '2026-03-01' }, '2026-04'), false)
  })
  it('weights are contract values before VAT; projects that miss dates or value are named', () => {
    const run = { status: 'in_progress', start_date: '2026-01-01', end_date: '2026-12-31' }
    const { values, skipped } = officeShareValues([
      { id: 'a', ...run, contract_amount: 1070 },
      { id: 'b', ...run, contract_amount: 9999, quotations: [{ id: 'q', status: 'อนุมัติแล้ว', subtotal: 3000, vat_amount: 210 }] },
      { id: 'no-value', ...run },
      { id: 'no-dates', status: 'in_progress', contract_amount: 1070 },
      { id: 'cancelled', ...run, status: 'cancelled', contract_amount: 1070 },
      { id: 'over', ...run, end_date: '2026-02-28', contract_amount: 1070 },
    ], '2026-06')
    assert.deepEqual(values, [{ key: 'a', value: 1000 }, { key: 'b', value: 3000 }])
    assert.deepEqual(skipped.map((p) => p.id), ['no-value', 'no-dates'])
  })
  it('allocates all of the cost by value and sums exactly', () => {
    const rows = allocateOfficeCost({ '5270-01': 1000 }, [{ key: 'a', value: 1000 }, { key: 'b', value: 3000 }])
    assert.deepEqual(rows.map((r) => [r.key, r.pct, r.amount]), [['b', 75, 750], ['a', 25, 250]])
    assert.deepEqual(allocateOfficeCost({ '5270-01': 1000 }, []), [])
    const odd = allocateOfficeCost({ '5270-01': 100 }, ['x', 'y', 'z'].map((key) => ({ key, value: 1 })))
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
    const rows = allocateOfficeCost(byAccount, ['x', 'y', 'z'].map((key) => ({ key, value: 1 })))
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
