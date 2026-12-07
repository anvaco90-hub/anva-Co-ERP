import test from 'node:test'
import assert from 'node:assert/strict'
import { ensureGrnAccountingAndAp } from '../src/lib/goodsReceiptAccounting.js'

// One thenable builder for every chain: the answer depends only on table + operation.
function fakeClient({ accounts = ['1140-01', '1150-01', '2110-01'], errors = {} } = {}) {
  const writes = []
  const data = {
    goods_receipts: { id: 'g1', grn_no: 'RI-1', po_id: 'p1', received_date: '2026-12-07' },
    goods_receipt_items: [{ qty_received: 1, unit_cost: 100 }],
    chart_of_accounts: accounts.map((code) => ({ id: code, account_code: code })),
  }
  const from = (table) => {
    let op = 'select'
    let one = false
    const q = new Proxy({}, {
      get: (_, key) => {
        if (key === 'then') {
          const error = errors[`${table}.${op}`] || null
          const rows = op === 'insert' && table === 'journal_entries' ? { id: 'jv1' } : data[table] ?? null
          const shaped = table === 'goods_receipts' && !one ? [data.goods_receipts] : rows
          return (resolve) => resolve({ data: error ? null : shaped, error })
        }
        return (arg) => {
          if (key === 'single' || key === 'maybeSingle') one = true
          if (['insert', 'update', 'delete'].includes(key)) {
            op = key
            writes.push({ table, op, arg })
          }
          return q
        }
      },
    })
    return q
  }
  return { from, rpc: async () => ({ data: 'JV-1', error: null }), writes }
}

const run = (client) =>
  ensureGrnAccountingAndAp({ grnId: 'g1', po: { id: 'p1', po_no: 'PO-1', tax_type: 'vat_excluded', vat_rate: 7 } }, client)
const wrote = (client, table, op) => client.writes.some((w) => w.table === table && w.op === op)

test('posts a balanced journal when every account exists', async () => {
  const client = fakeClient()
  await run(client)
  const lines = client.writes.find((w) => w.table === 'journal_entry_lines' && w.op === 'insert').arg
  const sum = (key) => lines.reduce((s, l) => s + l[key], 0)
  assert.equal(sum('debit'), 107)
  assert.equal(sum('credit'), 107)
})

for (const missing of ['1140-01', '1150-01', '2110-01']) {
  test(`missing account ${missing} is an error, and tax and AP are still recorded`, async () => {
    const client = fakeClient({ accounts: ['1140-01', '1150-01', '2110-01'].filter((c) => c !== missing) })
    await assert.rejects(run(client), new RegExp(missing))
    assert.equal(wrote(client, 'journal_entries', 'insert'), false)
    assert.equal(wrote(client, 'tax_records', 'insert'), true)
    assert.equal(wrote(client, 'accounts_payable', 'insert') || wrote(client, 'accounts_payable', 'update'), true)
  })
}

test('a failed journal header is an error', async () => {
  const client = fakeClient({ errors: { 'journal_entries.insert': { message: 'header boom' } } })
  await assert.rejects(run(client), /header boom/)
  assert.equal(wrote(client, 'journal_entry_lines', 'insert'), false)
})

test('failed journal lines roll the header back', async () => {
  const client = fakeClient({ errors: { 'journal_entry_lines.insert': { message: 'lines boom' } } })
  await assert.rejects(run(client), /lines boom/)
  assert.equal(wrote(client, 'journal_entries', 'delete'), true)
  assert.equal(wrote(client, 'goods_receipts', 'update'), false)
  const tax = client.writes.find((w) => w.table === 'tax_records' && w.op === 'insert').arg
  assert.equal(tax.journal_entry_id, null)
})
