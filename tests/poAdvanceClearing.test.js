import test from 'node:test'
import assert from 'node:assert/strict'
import { fetchPoPaymentContext } from '../src/lib/poPaymentAccounting.js'

// just enough of the query builder: filters by eq/in, awaitable
const fakeClient = (tables) => ({
  from(name) {
    let rows = tables[name] || []
    const q = {
      select: () => q, neq: () => q, ilike: () => q, limit: () => q,
      eq: (k, v) => ((rows = rows.filter((r) => r[k] === undefined || r[k] === v)), q),
      in: (k, v) => ((rows = rows.filter((r) => r[k] === undefined || v.includes(r[k]))), q),
      maybeSingle: async () => ({ data: rows[0] || null }),
      then: (ok, bad) => Promise.resolve({ data: rows }).then(ok, bad),
    }
    return q
  },
})

test('an advance already cleared by the goods receipt is not offered for clearing again', async () => {
  const jv = (reference_type, reference_id, debit, credit) => ({
    reference_type, reference_id, journal_entry_lines: [{ account_id: 'adv', debit, credit }],
  })
  const ctx = await fetchPoPaymentContext({ poId: 'po1' }, fakeClient({
    chart_of_accounts: [{ id: 'adv' }],
    goods_receipts: [{ id: 'grn1', po_id: 'po1' }],
    journal_entries: [jv('PAY', 'po1', 300, 0), jv('RI', 'grn1', 0, 200), jv('RI', 'other', 0, 50)],
  }))
  assert.equal(ctx.unclearedDepositBalance, 100)
})
