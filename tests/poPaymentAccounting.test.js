import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  computePoPaymentAccountingPlan,
  ensureAdvanceDepositAccountId,
} from '../src/lib/poPaymentAccounting.js'

const roleCodes = {
  ap_trade: '2111-99',
  advance_deposit: '1171-99',
  wht_payable_pnd3: '2121-91',
  wht_payable_pnd53: '2121-92',
}

const base = {
  type: 'disburse',
  docType: 'PO',
  payAmount: 9700,
  totalPayable: 10700,
  subtotalBeforeVat: 10000,
  whtRate: 3,
  totalWhtAmount: 300,
  vendorName: 'บริษัท เอบีซี จำกัด',
}

describe('computePoPaymentAccountingPlan roleCodes', () => {
  it('post-receipt debits ap_trade role, WHT credits pnd53 role', () => {
    const p = computePoPaymentAccountingPlan({ ...base, hasGoodsReceipt: true, roleCodes })
    assert.equal(p.debitTargetCode, '2111-99')
    assert.equal(p.whtAccountCode, '2121-92')
    assert.equal(p.totalDebit, p.totalCredit)
  })

  it('pre-receipt debits advance_deposit role', () => {
    const p = computePoPaymentAccountingPlan({ ...base, hasGoodsReceipt: false, roleCodes })
    assert.equal(p.debitTargetCode, '1171-99')
    assert.equal(p.totalDebit, p.totalCredit)
  })

  it('individual vendor WHT credits pnd3 role', () => {
    const p = computePoPaymentAccountingPlan({ ...base, vendorName: 'นายสมชาย ใจดี', roleCodes })
    assert.equal(p.whtAccountCode, '2121-91')
  })

  it('no roleCodes keeps legacy codes and identical numbers', () => {
    for (const hasGoodsReceipt of [true, false]) {
      const legacy = computePoPaymentAccountingPlan({ ...base, hasGoodsReceipt, unclearedDepositBalance: 500 })
      const withRoles = computePoPaymentAccountingPlan({ ...base, hasGoodsReceipt, unclearedDepositBalance: 500, roleCodes })
      assert.equal(legacy.debitTargetCode, hasGoodsReceipt ? '2110-01' : '1170-01')
      assert.equal(legacy.whtAccountCode, '2120-02')
      assert.equal(legacy.totalDebit, legacy.totalCredit)
      for (const k of ['debitTargetAmount', 'whtForThisPayment', 'bankCreditAmount', 'totalDebit', 'totalCredit', 'depositToClear']) {
        assert.equal(withRoles[k], legacy[k], k)
      }
    }
  })

  it('null role code falls back to default', () => {
    const p = computePoPaymentAccountingPlan({ ...base, roleCodes: { ap_trade: null } })
    assert.equal(p.debitTargetCode, '2110-01')
  })
})

function fakeClient(tables) {
  const calls = []
  return {
    calls,
    from(table) {
      const rec = { table, ops: [] }
      calls.push(rec)
      const b = {}
      for (const m of ['select', 'eq', 'insert']) b[m] = (...a) => (rec.ops.push([m, ...a]), b)
      b.maybeSingle = async () => tables[table] ?? { data: null, error: null }
      return b
    },
  }
}

describe('ensureAdvanceDepositAccountId', () => {
  it('returns account_id of advance_deposit role', async () => {
    const c = fakeClient({ accounting_account_roles: { data: { account_id: 'acc-1' }, error: null } })
    assert.equal(await ensureAdvanceDepositAccountId(c), 'acc-1')
    assert.deepEqual(c.calls[0].ops.find((o) => o[0] === 'eq'), ['eq', 'role_key', 'advance_deposit'])
  })

  it('never inserts a chart_of_accounts row', async () => {
    const c = fakeClient({})
    assert.equal(await ensureAdvanceDepositAccountId(c), null)
    assert.ok(!c.calls.some((r) => r.ops.some((o) => o[0] === 'insert')))
  })
})
