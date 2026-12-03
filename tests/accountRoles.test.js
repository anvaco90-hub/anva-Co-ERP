import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  ROLE_DEFS,
  validateRoleAssignment,
  getRoleCodes,
  invalidateRoleCodes,
  saveAccountRole,
  fetchAccountRoles,
  fetchPaymentAccounts,
  deactivatePaymentAccount,
} from '../src/lib/accountRoles.js'

function fakeClient(config = {}) {
  const calls = []
  return {
    calls,
    from(table) {
      const rec = { table, ops: [] }
      calls.push(rec)
      const res = () => config[table] ?? { data: [], error: null }
      const b = {}
      for (const m of ['select', 'eq', 'order', 'update', 'insert', 'upsert']) {
        b[m] = (...a) => (rec.ops.push([m, ...a]), b)
      }
      b.then = (ok, ko) => Promise.resolve(res()).then(ok, ko)
      return b
    },
  }
}

describe('validateRoleAssignment', () => {
  it('rejects wrong category', () => {
    assert.notEqual(validateRoleAssignment('ap_trade', { account_category: 'Expense', is_active: true }), '')
  })
  it('accepts matching active account', () => {
    assert.equal(validateRoleAssignment('ap_trade', { account_category: 'Liability', is_active: true }), '')
  })
  it('rejects inactive account', () => {
    assert.notEqual(validateRoleAssignment('ap_trade', { account_category: 'Liability', is_active: false }), '')
  })
  it('has 8 phase-1 roles', () => {
    assert.equal(ROLE_DEFS.filter((r) => r.phase === 1).length, 8)
  })
})

describe('role codes cache', () => {
  const rows = {
    accounting_account_roles: {
      data: [
        { role_key: 'ap_trade', label: 'x', account_id: 'a1', chart_of_accounts: { account_code: '2110-01', account_name_th: 'เจ้าหนี้' } },
      ],
      error: null,
    },
  }
  it('maps rows, calls client once, reloads after invalidate', async () => {
    invalidateRoleCodes()
    const c = fakeClient(rows)
    assert.deepEqual(await getRoleCodes(c), { ap_trade: '2110-01' })
    await getRoleCodes(c)
    assert.equal(c.calls.length, 1)
    invalidateRoleCodes()
    await getRoleCodes(c)
    assert.equal(c.calls.length, 2)
  })
  it('saveAccountRole upserts by role_key and invalidates', async () => {
    invalidateRoleCodes()
    const c = fakeClient(rows)
    await getRoleCodes(c)
    await saveAccountRole('ap_trade', 'a2', c)
    const upd = c.calls[1]
    assert.equal(upd.table, 'accounting_account_roles')
    assert.deepEqual(upd.ops[0].slice(1), [
      { role_key: 'ap_trade', label: 'เจ้าหนี้การค้า', required_category: 'Liability', account_id: 'a2' },
      { onConflict: 'role_key' },
    ])
    assert.equal(upd.ops[1][0], 'select')
    await getRoleCodes(c)
    assert.equal(c.calls.length, 3)
  })
  it('saveAccountRole throws on empty result', async () => {
    const c = fakeClient({ accounting_account_roles: { data: [], error: null } })
    await assert.rejects(saveAccountRole('ap_trade', 'a2', c), /ไม่สำเร็จ/)
  })
  it('fetchAccountRoles flattens join', async () => {
    const out = await fetchAccountRoles(fakeClient(rows))
    assert.deepEqual(out[0], { role_key: 'ap_trade', label: 'x', account_id: 'a1', account_code: '2110-01', account_name_th: 'เจ้าหนี้' })
  })
})

describe('payment accounts', () => {
  it('activeOnly filters is_active', async () => {
    const c = fakeClient()
    await fetchPaymentAccounts({}, c)
    assert.ok(c.calls[0].ops.some((o) => o[0] === 'eq' && o[1] === 'is_active' && o[2] === true))
  })
  it('deactivate sets is_active false', async () => {
    const c = fakeClient()
    await deactivatePaymentAccount('p1', c)
    assert.deepEqual(c.calls[0].ops[0], ['update', { is_active: false }])
  })
})
