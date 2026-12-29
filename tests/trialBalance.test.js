import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildTrialBalance } from '../src/lib/trialBalance.js'
import { accountingFilterRange } from '../src/lib/accountingDateFilter.js'

test('each balance sits on one side and the totals balance', () => {
  const { rows, totals, difference } = buildTrialBalance([
    { account_id: 'a', account_code: '1110-01', account_name: 'เงินสด', opening: 100, debit: 50, credit: 170.1 },
    { account_id: 'b', account_code: '4110-01', account_name: 'รายได้', opening: -100, debit: 170.1, credit: 50 },
  ])
  assert.deepEqual(rows[0], { id: 'a', code: '1110-01', name: 'เงินสด', openDr: 100, openCr: 0, debit: 50, credit: 170.1, closeDr: 0, closeCr: 20.1 })
  assert.deepEqual(totals, { openDr: 100, openCr: 100, debit: 220.1, credit: 220.1, closeDr: 20.1, closeCr: 20.1 })
  assert.equal(difference, 0)
})

test('a line without an account stays visible, and a gap is reported', () => {
  const { rows, difference } = buildTrialBalance([{ account_id: null, account_code: null, account_name: null, opening: 0, debit: 0.3, credit: 0 }])
  assert.equal(rows[0].name, 'ไม่ระบุบัญชี')
  assert.equal(difference, 0.3)
})

test('date filter becomes a from-to range', () => {
  assert.deepEqual(accountingFilterRange({ mode: 'all' }), { from: null, to: null })
  assert.deepEqual(accountingFilterRange({ mode: 'day', date: '2026-12-29' }), { from: '2026-12-29', to: '2026-12-29' })
  assert.deepEqual(accountingFilterRange({ mode: 'month', year: 2028, month: 2 }), { from: '2028-02-01', to: '2028-02-29' })
  assert.deepEqual(accountingFilterRange({ mode: 'month', year: '2026', month: '12' }), { from: '2026-12-01', to: '2026-12-31' })
  assert.deepEqual(accountingFilterRange({ mode: 'year', year: 2026 }), { from: '2026-01-01', to: '2026-12-31' })
  assert.deepEqual(accountingFilterRange({ mode: 'range', fromDate: '', toDate: '2026-12-05' }), { from: null, to: '2026-12-05' })
})
