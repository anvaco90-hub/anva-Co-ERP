import { test } from 'node:test'
import assert from 'node:assert/strict'
import { executeQuotationDirectStockIssue } from '../src/lib/quotationStockCheck.js'

function fakeClient(responses) {
  const calls = []
  const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: null }) }
  return {
    calls,
    rpc: async (name, args) => {
      calls.push(args)
      return responses[calls.length - 1]
    },
    from: () => query,
  }
}

const run = (client) =>
  executeQuotationDirectStockIssue({
    quotation: { id: 'qt-1', quotation_no: 'QT-1', customer_name: 'ลูกค้า' },
    quotationItems: [{ item_id: 'inv-1', item_name: 'สายไฟ', quantity: 1 }],
    inventoryItems: [{ id: 'inv-1', name: 'สายไฟ', qty_on_hand: 5 }],
    client,
  })

test('QT direct issue skips approval', async () => {
  const client = fakeClient([{ data: 'iss-1' }])
  await run(client)
  assert.equal(client.calls.length, 1)
  assert.equal(client.calls[0].p_require_approval, false)
})

test('QT direct issue leaves stock lots and the journal to the RPC', async () => {
  const client = fakeClient([{ data: 'iss-1' }])
  const tables = []
  const from = client.from
  client.from = (table) => {
    tables.push(table)
    return from()
  }
  await run(client)
  assert.deepEqual(tables, [])
})

test('QT direct issue retries without the flag only when the DB lacks it (before 079)', async () => {
  const client = fakeClient([{ error: { code: 'PGRST202', message: 'not found' } }, { data: 'iss-1' }])
  await run(client)
  assert.equal('p_require_approval' in client.calls[1], false)
  assert.equal(client.calls[1].p_issue_target, 'customer')
})

test('QT direct issue never retries other errors, so no pending issue is created', async () => {
  const client = fakeClient([{ error: { code: '42501', message: 'ไม่มีสิทธิ์' } }, { data: 'iss-1' }])
  await assert.rejects(run(client), /ไม่มีสิทธิ์/)
  assert.equal(client.calls.length, 1)
})
