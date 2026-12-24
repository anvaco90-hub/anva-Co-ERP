import test from 'node:test'
import assert from 'node:assert/strict'
import { issueAfterReceipt, readIssuedQty } from '../src/lib/autoIssue.js'

const query = (result) => {
  const q = { select: () => q, eq: () => q, ilike: () => q, single: () => q, then: (ok, ko) => Promise.resolve(result).then(ok, ko) }
  return q
}
const clientOf = (tables = {}) => ({ from: (t) => query(tables[t] ?? { data: [], error: null }) })
const base = { quotations: { data: { id: 'q1', quotation_no: 'QT-1' }, error: null } }

const run = (tables, { docs = { issues: [], loadErrors: [] }, result = { ok: true, message: 'เบิกแล้ว' } } = {}) => {
  const issued = []
  return issueAfterReceipt('q1', null, {
    client: clientOf({ ...base, ...tables }),
    fetchDocs: async () => docs,
    issueStock: async (args) => (issued.push(args), result),
    readAll: async () => tables.inventory ?? { data: [], error: null },
  }).then((msg) => ({ msg, issued }))
}

test('issues once and reports it', async () => {
  const { msg, issued } = await run({})
  assert.equal(issued.length, 1)
  assert.match(msg, /เบิกแล้ว/)
})

test('does not issue when the earlier issues could not be read', async () => {
  const { msg, issued } = await run({}, { docs: { issues: [], loadErrors: [{ table: 'stock_issues' }] } })
  assert.equal(issued.length, 0)
  assert.match(msg, /ยังไม่ได้เบิก.*อ่านรายการเบิกเดิมไม่สำเร็จ/)
})

test('does not issue and says why when the quotation lines cannot be read', async () => {
  const { msg, issued } = await run({ quotation_items: { data: null, error: { message: 'boom' } } })
  assert.equal(issued.length, 0)
  assert.match(msg, /ยังไม่ได้เบิก.*boom/)
})

test('a refused issue (ok: false) is shown, not swallowed', async () => {
  const { msg } = await run({}, { result: { ok: false, message: 'สต็อกเป็น 0' } })
  assert.match(msg, /ยังไม่ได้เบิก.*สต็อกเป็น 0/)
})

test('readIssuedQty throws instead of answering "nothing issued" on a failed read', async () => {
  const client = clientOf({ stock_issues: { data: null, error: { message: 'offline' } } })
  await assert.rejects(readIssuedQty('QT-1', client), /offline/)
})
