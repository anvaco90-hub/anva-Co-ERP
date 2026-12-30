import test from 'node:test'
import assert from 'node:assert/strict'
import { groupPaymentAccounts, paymentAccountLabel, accountNameByCode } from '../src/lib/paymentAccountOptions.js'

const rows = [
  { id: 1, kind: 'bank', display_name: 'KBANK', account_no: '111', account_code: '1110-02' },
  { id: 2, kind: 'cash', display_name: 'เงินสด', account_no: null, account_code: '1110-01' },
  { id: 3, kind: 'bank', display_name: 'SCB', account_no: '222', account_code: '1110-03' },
  { id: 4, kind: 'bank', display_name: 'ไม่มีรหัส', account_no: '333', account_code: null },
]

test('groups by kind and keeps order', () => {
  const g = groupPaymentAccounts(rows)
  assert.deepEqual(g.banks.map((o) => o.code), ['1110-02', '1110-03'])
  assert.deepEqual(g.cash.map((o) => o.code), ['1110-01'])
  assert.deepEqual(g.all.map((o) => o.id), [1, 2, 3])
  assert.deepEqual(g.banks[0], { id: 1, code: '1110-02', name: 'KBANK', accountNo: '111', kind: 'bank' })
})

test('drops rows without account_code', () => {
  assert.equal(groupPaymentAccounts(rows).all.some((o) => o.id === 4), false)
  assert.deepEqual(groupPaymentAccounts(null).all, [])
})

test('label with and without account number', () => {
  const g = groupPaymentAccounts(rows)
  assert.equal(paymentAccountLabel(g.banks[0]), 'KBANK - 111 (1110-02)')
  assert.equal(paymentAccountLabel(g.cash[0]), 'เงินสด (1110-01)')
})

test('accountNameByCode falls back to code then dash', () => {
  const { all } = groupPaymentAccounts(rows)
  assert.equal(accountNameByCode(all, '1110-02'), 'KBANK')
  assert.equal(accountNameByCode(all, '9999-99'), '9999-99')
  assert.equal(accountNameByCode(all, null), '-')
  assert.equal(accountNameByCode(undefined, ''), '-')
})
